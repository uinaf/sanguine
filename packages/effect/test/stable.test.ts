import { glob, readFile } from "node:fs/promises";
import { join } from "node:path";

import { expect, test } from "vite-plus/test";

const root = join(import.meta.dirname, "../../..");
const effect = process.env["EFFECT"] ?? "effect";

const shipped = ["packages/effect/src/**/*.ts", "proto/effect/{gen,ts}/**/*.ts"];

function usesIn(file: string, code: string): Array<string> {
  const uses: Array<string> = [];

  for (const [, names = "", from = ""] of code.matchAll(
    /(?:import|export)\s+(?:type\s+)?(?<names>\{[^}]*\}|[^;"]*?)\s+from\s+"(?<from>effect[^"]*)"/gu,
  )) {
    if (from !== "effect" || !names.startsWith("{") || names.includes(" as ")) {
      throw new Error(
        `${file} takes ${names} from "${from}". Take a module by its name, from "effect".`,
      );
    }

    for (const [name] of names.replaceAll(/\btype\b/gu, "").matchAll(/\w+/gu)) {
      uses.push(...(code.match(new RegExp(`(?<![\\w.])${name}\\.\\w+`, "gu")) ?? []));
    }
  }

  return uses;
}

function stabilityOf(types: string, name: string): Array<string> {
  const declared = new RegExp(
    `^(?:export (?:declare )?(?:abstract )?(?:const|function|class|type|interface|namespace) ${name}\\b|\\s*\\w+ as ${name}\\b)`,
    "gmu",
  );

  return [...types.matchAll(declared)].map(({ index }) => {
    const before = types
      .slice(0, index)
      .trimEnd()
      .replace(/export \{$/u, "")
      .trimEnd();

    const comment = before.endsWith("*/") ? before.slice(before.lastIndexOf("/**")) : "";

    return /@stability (?<word>\w+)/u.exec(comment)?.[1] ?? "nothing";
  });
}

test("the Effect SDK uses only what Effect calls stable", async () => {
  const uses = new Set<string>();

  for await (const file of glob(shipped, { cwd: root })) {
    for (const use of usesIn(file, await readFile(join(root, file), "utf8"))) {
      uses.add(use);
    }
  }

  const words = await Promise.all(
    [...uses].toSorted().map(async (use) => {
      const [from = "", name = ""] = use.split(".");

      const types = await readFile(
        join(import.meta.dirname, "../node_modules", effect, "dist", `${from}.d.ts`),
        "utf8",
      );

      const said = new Set(stabilityOf(types, name).filter((word) => word !== "nothing"));

      return [use, said.size === 0 ? "unknown" : [...said].join(" and ")] as const;
    }),
  );

  expect(uses.size).toBeGreaterThan(50);
  expect(words.filter(([, word]) => word !== "stable")).toEqual([]);
});
