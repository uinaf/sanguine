import { copyFile, mkdir, readdir, readFile, stat, writeFile } from "node:fs/promises";
import { dirname, join, resolve } from "node:path";
import { blood } from "./blood.ts";
import { bloodCheck } from "./blood-check.ts";
import { effect } from "./effect.ts";
import { checkFrozen } from "./frozen.ts";
import { jsonSchema } from "./json-schema.ts";
import { readSchema } from "./model.ts";
import { typescript } from "./typescript.ts";

const [, , name = "", folder = resolve(import.meta.dirname, "../../..")] = process.argv;
const root = resolve(folder);

const versions = async (): Promise<ReadonlyArray<string>> =>
  (await readdir(join(root, "proto"))).filter((entry) => /^v[1-9][0-9]*$/u.test(entry));

const isFile = async (path: string): Promise<boolean> =>
  stat(path).then(
    (found) => found.isFile(),
    () => false,
  );

const outputs = async (): Promise<ReadonlyMap<string, string>> => {
  const files = new Map<string, string>();

  for (const version of await versions()) {
    const source = `proto/${version}/sanguine.proto`;
    const schema = readSchema(await readFile(join(root, source), "utf8"));
    files.set(`proto/gen/${version}.ts`, typescript(schema, source));
    files.set(`proto/gen/${version}.schema.json`, jsonSchema(schema, source));
    files.set(`proto/effect/gen/${version}.ts`, effect(schema, source, version));
    files.set(`blood/schema/${version}.blood`, blood(schema, source, version));
    files.set(`blood/schema-check/${version}.blood`, bloodCheck(schema, source, version));
  }

  return files;
};

const generate = async (): Promise<void> => {
  for (const [path, content] of await outputs()) {
    await mkdir(dirname(join(root, path)), { recursive: true });
    await writeFile(join(root, path), content);
  }
};

const check = async (): Promise<void> => {
  for (const [path, content] of await outputs()) {
    const found = await readFile(join(root, path), "utf8").catch(() => undefined);

    if (found !== content) {
      console.error(
        `${path} is stale. Run the generate task of tools/schema and commit the result.`,
      );
      process.exitCode = 1;
    }
  }

  const problems = await checkFrozen(root);

  if (problems.length > 0) {
    console.error(`${problems.join("\n")}\nPut the change into a new protocol version.`);
    process.exitCode = 1;
  }
};

const freeze = async (): Promise<void> => {
  await mkdir(join(root, "proto/frozen"), { recursive: true });

  for (const version of await versions()) {
    const copy = join(root, `proto/frozen/${version}.proto`);

    if (!(await isFile(copy))) {
      await copyFile(join(root, `proto/${version}/sanguine.proto`), copy);
    }
  }
};

const commands = new Map([
  ["generate", generate],
  ["check", check],
  ["freeze", freeze],
]);

const command = commands.get(name);

if (command === undefined) {
  console.error("Usage: node tools/schema/src/main.ts generate|check|freeze [folder]");
  process.exitCode = 2;
} else {
  await command();
}
