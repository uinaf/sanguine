import { execFile } from "node:child_process";
import { existsSync } from "node:fs";
import { cp, mkdir, mkdtemp, readdir, readFile, rename, rm, writeFile } from "node:fs/promises";
import { join } from "node:path";
import { promisify } from "node:util";

import { thisCheckout } from "../../checkout.ts";
import { CouldNotRun, exit, runMain } from "../../exit.ts";
import { cacheFolder, tools } from "../../toolchain.ts";
import { built, parserStamp } from "../src/load.ts";
import { loadParser, type Parser } from "../src/parser.ts";
import { kid, type Node } from "../src/tree.ts";

const source = {
  version: "0.0.20",
  commit: "aca318dd3399d2e5fd63f1c4ac201eb34419c615",
  repository: "https://github.com/anomalyco/blood.git",
};

const folders = ["std", "compiler", "pkg"];

const run = promisify(execFile);
const here = import.meta.dirname;
const { root } = thisCheckout();
const cache = join(cacheFolder(root), "blood-lint");

async function fetchCompiler(): Promise<string> {
  const target = join(cache, source.commit);

  if (existsSync(target)) {
    return target;
  }

  await mkdir(cache, { recursive: true });

  const scratch = await mkdtemp(join(cache, ".new-"));

  const git = (...args: Array<string>): Promise<{ stdout: string }> =>
    run("git", ["-C", scratch, ...args]);

  try {
    await git("init", "--quiet");
    await git("remote", "add", "origin", source.repository);
    await git("sparse-checkout", "set", ...folders);
    await git("fetch", "--quiet", "--depth=1", "--filter=blob:none", "origin", source.commit);
    await git("checkout", "--quiet", source.commit);
    await rm(join(scratch, ".git"), { recursive: true });
    await rename(scratch, target).catch((error: unknown) => {
      if (!existsSync(target)) {
        throw error;
      }
    });
  } catch (error) {
    throw new CouldNotRun(`cannot fetch the source of Blood ${source.version}`, { cause: error });
  } finally {
    await rm(scratch, { recursive: true, force: true });
  }

  return target;
}

async function buildParser(compiler: string, output: string): Promise<void> {
  const work = await mkdtemp(join(cache, ".work-"));

  try {
    await Promise.all(
      folders.map((folder) => cp(join(compiler, folder), join(work, folder), { recursive: true })),
    );
    await mkdir(join(work, "parser"));
    await Promise.all(
      ["package.blood", "parser.blood"].map((file) =>
        cp(join(here, file), join(work, "parser", file)),
      ),
    );
    await writeFile(
      join(work, "workspace.blood"),
      'Workspace { members: ["std", "compiler", "pkg/**", "parser"] }\n',
    );
    await run(
      "node",
      [
        join(here, "../../pinned.ts"),
        "blood",
        "build",
        "sanguine_parser.parse_source",
        "--emit=cdylib",
        "--target=wasm32-unknown-unknown",
        "--opt=z",
        "-o",
        output,
      ],
      { cwd: work },
    );
  } finally {
    await rm(work, { recursive: true, force: true });
  }
}

async function bloodFiles(folder: string): Promise<Array<string>> {
  const entries = await readdir(folder, { recursive: true });

  return entries
    .filter((name) => name.endsWith(".blood") && !/(?:_tests|_spec|package)\.blood$/u.test(name))
    .toSorted()
    .map((name) => join(folder, name));
}

function signature(bytes: Uint8Array, item: Node): string {
  const text = (lo: number, hi: number): string =>
    new TextDecoder().decode(bytes.subarray(lo, hi)).trim();

  const body =
    item.kind === "Fn" ? kid(item, "body") : item.kind === "Const" ? kid(item, "value") : undefined;

  if (body === undefined) {
    return text(item.lo, item.hi);
  }

  const head = text(item.lo, body.lo);

  return head.endsWith("=") ? `${head} ()` : `${head} {}`;
}

async function writeSignatures(parser: Parser, std: string, output: string): Promise<void> {
  const kinds = new Set(["Fn", "Sig", "Struct", "Enum", "Alias", "Trait", "Const"]);
  const signatures: Array<string> = [];

  for (const file of await bloodFiles(std)) {
    const bytes = await readFile(file);
    const parsed = parser.source(bytes);

    if (parsed.tag === "refused") {
      throw new CouldNotRun(`the parser refused ${file}: ${parsed.reason}`);
    }

    signatures.push(
      ...parsed.root.kids
        .filter((item) => kinds.has(item.kind))
        .map(
          (item) => `namespace ${kid(item, "namespace")?.text || "std"}\n${signature(bytes, item)}`,
        ),
    );
  }

  await writeFile(output, `${signatures.join("\n")}\n`);
}

await runMain(async () => {
  if (tools.blood.version !== source.version) {
    throw new CouldNotRun(
      `the lint has the parser of Blood ${source.version}, but this repository uses ${tools.blood.version}. Update \`source\` in tools/blood-lint/parser/build.ts, then run its tests and \`probe\``,
    );
  }

  const stamp = await parserStamp();
  const compiler = await fetchCompiler();
  const fresh = await mkdtemp(join(cache, ".built-"));

  try {
    await buildParser(compiler, join(fresh, "parser.wasm"));

    const parser = await loadParser(await readFile(join(fresh, "parser.wasm")));

    await writeSignatures(parser, join(compiler, "std"), join(fresh, "std.blood"));
    await writeFile(join(fresh, "stamp"), stamp);
    await mkdir(built, { recursive: true });

    for (const name of ["parser.wasm", "std.blood", "stamp"]) {
      await rename(join(fresh, name), join(built, name));
    }
  } finally {
    await rm(fresh, { recursive: true, force: true });
  }

  return exit.ok;
});
