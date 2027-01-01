import { execFile } from "node:child_process";
import { cp, readdir, readFile } from "node:fs/promises";
import { join } from "node:path";
import { promisify } from "node:util";

import { bloodSource, sourceFolder } from "../../blood-source.ts";
import type { Extra } from "../../build.ts";
import { root } from "../../built.ts";
import { CouldNotRun } from "../../exit.ts";
import { installSource } from "../../install.ts";
import { archivesFolder } from "../../archives.ts";
import { loadParser, type Parser } from "../src/parser.ts";
import { kid, type Node } from "../src/tree.ts";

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
    const { folders, version } = bloodSource;

    await installSource(root, archivesFolder(root));

    const stamp = await readFile(join(sourceFolder(root), "pkg/otel/attribute.blood"), "utf8");

    if (!stamp.includes(`SDK_VERSION: str = "${version}"`)) {
      throw new CouldNotRun(
        `the source for the parser of the lint is not Blood ${version}. Update the commit and the tree ids in tools/blood-source.ts`,
      );
    }

    await Promise.all(
      Object.keys(folders).map((folder) =>
        cp(join(sourceFolder(root), folder), join(sources, folder), { recursive: true }),
      ),
    );

    await promisify(execFile)("chmod", ["-R", "u+w", sources]);

    return ["std", "compiler", "pkg/**"];
  },
  makeMore: async (built, sources) => ({
    "std.blood": await signaturesOf(await loadParser(built), join(sources, "std")),
  }),
};
