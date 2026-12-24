import { readdir, readFile } from "node:fs/promises";
import { basename, dirname, join } from "node:path";
import { type Enum, type Field, type Message, readSchema, type Schema } from "./model.ts";
import { snake } from "./names.ts";

type Fact = string | number | boolean | undefined;

type Facts = Readonly<Record<string, Fact>>;

const factsOfMessage = ({ name, comment, fields, oneofs, root, ...limits }: Message): Facts => ({
  ...limits,
  root: root !== undefined,
  maxDepth: root?.maxDepth,
});

const factsOfField = ({ name, comment, type, ...rest }: Field): Facts => ({ ...type, ...rest });

const factsOfEnum = ({ name, values }: Enum): ReadonlyArray<readonly [string, Facts]> => [
  [name, {}],
  ...values.map((value) => [`${name}.${value.name}`, { number: value.number }] as const),
];

const factsOf = (schema: Schema): ReadonlyMap<string, Facts> =>
  new Map([
    ["file", { package: schema.package }],
    ...schema.messages.flatMap((message) => [
      [message.name, factsOfMessage(message)] as const,
      ...message.fields.map(
        (field) => [`${message.name}.${field.name}`, factsOfField(field)] as const,
      ),
    ]),
    ...schema.enums.flatMap(factsOfEnum),
  ]);

const say = (fact: Fact): string => (fact === undefined ? "not set" : String(fact));

export const changesSince = (frozen: Schema, current: Schema): ReadonlyArray<string> => {
  const before = factsOf(frozen);
  const after = factsOf(current);

  return [...new Set([...before.keys(), ...after.keys()])].flatMap((where) => {
    const old = before.get(where);
    const now = after.get(where);

    if (old === undefined) {
      return [`${where} is new`];
    }

    if (now === undefined) {
      return [`${where} is gone`];
    }

    return [...new Set([...Object.keys(old), ...Object.keys(now)])].flatMap((name) =>
      old[name] === now[name]
        ? []
        : [`${where}: ${snake(name)} was ${say(old[name])} and is ${say(now[name])}`],
    );
  });
};

export const checkFrozen = async (root: string): Promise<ReadonlyArray<string>> => {
  const all = await readdir(join(root, "proto"), { recursive: true });
  const files = all.flatMap((path) => (dirname(path) === "frozen" ? [basename(path)] : []));
  const problems: Array<string> = [];

  for (const file of files) {
    const version = file.replace(/\.proto$/u, "");
    const path = `proto/${version}/sanguine.proto`;
    const frozen = readSchema(await readFile(join(root, "proto/frozen", file), "utf8"));
    const source = await readFile(join(root, path), "utf8").catch(() => undefined);

    const changes =
      source === undefined ? ["the file is gone"] : changesSince(frozen, readSchema(source));

    problems.push(...changes.map((change) => `${path} is frozen. ${change}`));
  }

  return problems;
};
