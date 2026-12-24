import { mkdir, readFile, writeFile } from "node:fs/promises";
import { dirname, join, resolve } from "node:path";
import { blood } from "./blood.ts";
import { bloodCheck } from "./blood-check.ts";
import { readSchema } from "./model.ts";
import { strict } from "./strict.ts";
import { typescript } from "./typescript.ts";

const root = resolve(import.meta.dirname, "../../..");
const versions = ["v1"];

const outputs = async (): Promise<ReadonlyMap<string, string>> => {
  const files = new Map<string, string>();

  for (const version of versions) {
    const source = `proto/${version}/sanguine.proto`;
    const schema = readSchema(await readFile(join(root, source), "utf8"));
    files.set(`proto/gen/${version}.ts`, typescript(schema, source));
    files.set(`tools/schema/strict/${version}.ts`, strict(schema, source));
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
};

const commands: Readonly<Record<string, (() => Promise<void>) | undefined>> = { generate, check };
const command = commands[process.argv[2] ?? ""];

if (command === undefined) {
  console.error("Usage: node tools/schema/src/main.ts generate|check");
  process.exitCode = 2;
} else {
  await command();
}
