import { execFile } from "node:child_process";
import { existsSync } from "node:fs";
import { cp, mkdir, mkdtemp, readdir, readFile, rename, rm } from "node:fs/promises";
import { join } from "node:path";
import { promisify } from "node:util";

import type { Extra } from "../../build.ts";
import { thisCheckout } from "../../checkout.ts";
import { CouldNotRun } from "../../exit.ts";
import { cacheFolder, tools } from "../../toolchain.ts";
import { loadParser, type Parser } from "../src/parser.ts";
import { kid, type Node } from "../src/tree.ts";

const source = {
  version: "0.0.22",
  commit: "0d07ddcf89721ce27cff19f8a346029fc0f28937",
  repository: "https://github.com/anomalyco/blood.git",
};

const folders = ["std", "compiler", "pkg"];

const run = promisify(execFile);
const fetchAttempts = 2;
const fetchLimitMs = 60_000;
const { root } = thisCheckout();
const cache = join(cacheFolder(root), "blood-lint");

async function fetchOnce(folder: string, limitMs: number, signal: AbortSignal): Promise<string> {
  const target = join(folder, source.commit);
  const scratch = await mkdtemp(join(folder, ".new-"));

  const patience = Math.ceil(limitMs / 1000) + 1;

  const slow = ["-c", "http.lowSpeedLimit=1000", "-c", `http.lowSpeedTime=${patience}`];

  const git = (...args: Array<string>): Promise<{ stdout: string }> =>
    run("git", ["-C", scratch, ...slow, ...args], { signal });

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
  } finally {
    await rm(scratch, { recursive: true, force: true });
  }

  return target;
}

export async function fetchCompiler(folder = cache, limitMs = fetchLimitMs): Promise<string> {
  const target = join(folder, source.commit);

  if (existsSync(target)) {
    return target;
  }

  await mkdir(folder, { recursive: true });

  for (let attempt = 1; ; attempt += 1) {
    const inTime = AbortSignal.timeout(limitMs);

    try {
      return await fetchOnce(folder, limitMs, inTime);
    } catch (error) {
      const why = inTime.aborted
        ? `cannot fetch the source of Blood ${source.version} in ${limitMs / 1000} s, try ${attempt} of ${fetchAttempts}`
        : `cannot fetch the source of Blood ${source.version}`;

      if (!inTime.aborted || attempt === fetchAttempts) {
        throw new CouldNotRun(why, { cause: error });
      }

      console.error(why);
    }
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

async function signaturesOf(parser: Parser, std: string): Promise<Uint8Array> {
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

  return new TextEncoder().encode(`${signatures.join("\n")}\n`);
}

/** The parser is a package beside the source of Blood, which comes from its repository. */
export const compilerPackages: Extra = {
  addPackages: async (sources) => {
    if (tools.blood.version !== source.version) {
      throw new CouldNotRun(
        `the lint has the parser of Blood ${source.version}, but this repository uses ${tools.blood.version}. Update \`source\` in tools/blood-lint/parser/build.ts, then run its tests and \`probe\``,
      );
    }

    const compiler = await fetchCompiler();

    await Promise.all(
      folders.map((folder) =>
        cp(join(compiler, folder), join(sources, folder), { recursive: true }),
      ),
    );

    return ["std", "compiler", "pkg/**"];
  },
  makeMore: async (built, sources) => ({
    "std.blood": await signaturesOf(await loadParser(built), join(sources, "std")),
  }),
};
