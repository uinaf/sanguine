import { mkdir, readFile, writeFile } from "node:fs/promises";
import { dirname, join, resolve } from "node:path";
import { blood } from "./blood.ts";
import { bloodCheck } from "./blood-check.ts";
import { effect } from "./effect.ts";
import { checkFrozen, freeze } from "./frozen.ts";
import { jsonSchema } from "./json-schema.ts";
import { checkSigns, readProtocols } from "./protocol.ts";
import { checkReleases } from "./releases.ts";
import { strict } from "./strict.ts";
import { typescript } from "./typescript.ts";

const [, , name = "", folder = resolve(import.meta.dirname, "../../..")] = process.argv;
const root = resolve(folder);

const outputs = async (): Promise<ReadonlyMap<string, string>> => {
  const files = new Map<string, string>();

  for (const { version, source, schema } of await readProtocols(root)) {
    files.set(`proto/gen/${version}.ts`, typescript(schema, source));
    files.set(`tools/schema/strict/${version}.ts`, strict(schema, source));
    files.set(`proto/gen/${version}.schema.json`, jsonSchema(schema, source));
    files.set(`proto/effect/gen/${version}.ts`, effect(schema, source, version));
    files.set(`blood/schema/${version}.blood`, blood(schema, source, version));
    files.set(`blood/schema-check/${version}.blood`, bloodCheck(schema, source, version));
  }

  return files;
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

  for (const [path, content] of await outputs()) {
    const found = await readFile(join(root, path), "utf8").catch(() => undefined);

    if (found !== content) {
      console.error(
        `${path} is stale. Run the generate task of tools/schema and commit the result.`,
      );
      process.exitCode = 1;
    }
  }
};

const commands = new Map([
  ["generate", generate],
  ["check", check],
  ["freeze", async () => freeze(root)],
]);

const command = commands.get(name);

if (command === undefined) {
  console.error("Usage: node tools/schema/src/main.ts generate|check|freeze [folder]");
  process.exitCode = 2;
} else {
  await command();
}
