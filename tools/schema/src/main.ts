import { mkdir, readdir, readFile, writeFile } from "node:fs/promises";
import { dirname, join, relative, resolve } from "node:path";
import { blood } from "./blood.ts";
import { bloodCheck } from "./blood-check.ts";
import { effect } from "./effect.ts";
import { checkFrozen, freeze } from "./frozen.ts";
import { jsonSchema } from "./json-schema.ts";
import { ABOUT_INTERNAL, checkSigns, readProtocols } from "./protocol.ts";
import { checkReleases } from "./releases.ts";
import { strict } from "./strict.ts";
import { typescript, typescriptOfCore } from "./typescript.ts";

const [, , name = "", folder = resolve(import.meta.dirname, "../../..")] = process.argv;
const root = resolve(folder);
const CORE = "packages/core/gen/core.ts";

const OUTPUT_FOLDERS = [
  "blood/schema",
  "blood/schema-check",
  "packages/core/gen",
  "proto/effect/gen",
  "proto/gen",
  "tools/schema/strict",
];

const WRITTEN_BY_HAND = new Set([
  "blood/schema/package.blood",
  "blood/schema/wire.blood",
  "blood/schema-check/check.blood",
  "blood/schema-check/package.blood",
  "tools/schema/strict/read.ts",
]);

const outputs = async (): Promise<ReadonlyMap<string, string>> => {
  const files = new Map<string, string>();
  const { versions, internal } = await readProtocols(root);

  for (const protocol of versions) {
    const { version, source, schema } = protocol;
    const { open, whole } = typescript(schema, source, version);
    files.set(`proto/gen/${version}.ts`, open);
    files.set(`proto/gen/${version}.messages.ts`, whole);
    files.set(`tools/schema/strict/${version}.ts`, strict(schema, source));
    files.set(`blood/schema/${version}.blood`, blood(schema, source, version));
    files.set(`proto/gen/${version}.schema.json`, jsonSchema(schema, source));
    files.set(`proto/effect/gen/${version}.ts`, effect(schema, source, version));
    const checked = internal?.version === version ? internal : protocol;
    files.set(
      `blood/schema-check/${version}.blood`,
      bloodCheck(checked.schema, checked.source, version),
    );
  }

  if (internal !== undefined) {
    const { version, source, schema } = internal;
    const { core, parts } = typescriptOfCore(schema, source, version);
    files.set(CORE, core);
    files.set(`proto/gen/${version}.parts.ts`, parts);
    files.set("tools/schema/strict/core.ts", strict(schema, source));
    files.set("blood/schema/core.blood", blood(schema, source, version));
  }

  return files;
};

const leftBehind = async (
  expected: ReadonlyMap<string, string>,
): Promise<ReadonlyArray<string>> => {
  const found = await Promise.all(
    OUTPUT_FOLDERS.map(async (folder) =>
      readdir(join(root, folder), { recursive: true, withFileTypes: true }).catch(() => []),
    ),
  );

  return found
    .flat()
    .flatMap((entry) =>
      entry.isDirectory() || entry.name === ".DS_Store"
        ? []
        : [relative(root, join(entry.parentPath, entry.name))],
    )
    .filter((path) => !expected.has(path) && !WRITTEN_BY_HAND.has(path))
    .toSorted();
};

const generate = async (): Promise<void> => {
  await checkSigns(root);

  for (const [path, content] of await outputs()) {
    await mkdir(dirname(join(root, path)), { recursive: true });
    await writeFile(join(root, path), content);
  }
};

const check = async (): Promise<void> => {
  await checkSigns(root);

  const { compared, notes, unseen, problems: released } = await checkReleases(root);
  const inCi = process.env["GITHUB_ACTIONS"] === "true";
  const problems = [...(await checkFrozen(root)), ...released, ...(inCi ? unseen : [])];

  const files = await outputs();

  if (files.has(CORE)) {
    console.log(ABOUT_INTERNAL);
  }

  for (const note of notes) {
    console.log(note);
  }

  console.log(
    compared === 0
      ? "There is no release yet, so there is no released protocol to compare with."
      : `Compared the frozen protocols with ${compared} releases.`,
  );

  if (!inCi && unseen.length > 0) {
    console.warn(`Warning: this check may have missed a release.\n${unseen.join("\n")}`);
  }

  if (problems.length > 0) {
    console.error(`${problems.join("\n")}\nPut the change into a new protocol version.`);
    process.exitCode = 1;
  }

  for (const [path, content] of files) {
    const found = await readFile(join(root, path), "utf8").catch(() => undefined);

    if (found !== content) {
      console.error(
        `${path} is stale. Run the generate task of tools/schema and commit the result.`,
      );
      process.exitCode = 1;
    }
  }

  for (const path of await leftBehind(files)) {
    console.error(`${path} comes from no protocol that is there. Delete it.`);
    process.exitCode = 1;
  }
};

const commands = new Map([
  ["generate", generate],
  ["check", check],
  [
    "freeze",
    async () => {
      await checkSigns(root);
      await readProtocols(root);
      await freeze(root);
    },
  ],
]);

const command = commands.get(name);

if (command === undefined) {
  console.error("Usage: node tools/schema/src/main.ts generate|check|freeze [folder]");
  process.exitCode = 2;
} else {
  await command();
}
