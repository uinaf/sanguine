import { join, relative } from "node:path";

import { array, instance, is, literal, object, parse, string, union, variant } from "valibot";
import { build } from "vite";

import type { PageFile } from "../../../packages/cloudflare/test/harness.ts";

const root = join(import.meta.dirname, "..");
const planFile = /\/plan\.ts$/u;

const Output = array(
  object({
    output: array(
      variant("type", [
        object({ type: literal("chunk"), fileName: string(), code: string() }),
        object({
          type: literal("asset"),
          fileName: string(),
          source: union([string(), instance(Uint8Array)]),
        }),
      ]),
    ),
  }),
);

const types: Readonly<Record<string, string>> = {
  html: "text/html; charset=utf-8",
  css: "text/css; charset=utf-8",
  wasm: "application/wasm",
};

const typeOf = (name: string): string => types[name.split(".").at(-1) ?? ""] ?? "text/javascript";

async function buildPage(plan: string): Promise<ReadonlyMap<string, PageFile>> {
  const built = await build({
    ...{ root, configFile: false, logLevel: "error", appType: "mpa" },
    resolve: { alias: { "../plan.ts": join(root, plan) } },
    build: {
      ...{ write: false, modulePreload: false },
      rolldownOptions: {
        output: {
          chunkFileNames: "[name]",
          codeSplitting: { groups: [{ name: (id) => relative(root, id), test: planFile }] },
        },
      },
    },
  });

  return new Map(
    parse(Output, [built].flat()).flatMap(({ output }) =>
      output.map((file) => {
        const { fileName } = file;
        const content = file.type === "chunk" ? file.code : file.source;
        const body = is(string(), content) ? new TextEncoder().encode(content) : content;

        return [
          fileName === "index.html" ? "/" : `/${fileName}`,
          { type: typeOf(fileName), body },
        ] as const;
      }),
    ),
  );
}

const pages = new Map<string, Promise<ReadonlyMap<string, PageFile>>>();

export function builtPage(plan: string): Promise<ReadonlyMap<string, PageFile>> {
  const page = pages.get(plan) ?? buildPage(plan);

  pages.set(plan, page);

  return page;
}
