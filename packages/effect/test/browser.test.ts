import { mkdtemp, rm } from "node:fs/promises";
import { tmpdir } from "node:os";
import { join } from "node:path";

import { createServer } from "vite";
import { expect, onTestFinished, test } from "vite-plus/test";

import { readTitle } from "../../../tools/pack/test/page.ts";
import { freePort } from "../../server/test/harness.ts";
import { openLocalServer } from "../../server/src/server.ts";
import { Plan } from "./live.ts";

const effect = process.env["EFFECT"] ?? "effect";

test("a page of a real browser opens a canvas, saves, and finds it again", async () => {
  const folder = await mkdtemp(join(tmpdir(), "sanguine-effect-"));
  const problems: Array<unknown> = [];

  const server = await openLocalServer({
    canvases: [Plan],
    port: await freePort(),
    file: join(folder, "canvas.db"),
    report: (problem) => problems.push(problem),
    note: () => {},
    page: (upgrades) =>
      createServer({
        ...{ root: join(import.meta.dirname, "page"), configFile: false, logLevel: "error" },
        ...{ appType: "mpa", cacheDir: join(folder, "vite") },
        resolve: { alias: { effect } },
        optimizeDeps: { noDiscovery: true },
        server: { middlewareMode: true, ws: { server: upgrades } },
      }),
  });

  onTestFinished(async () => {
    await server[Symbol.asyncDispose]();
    await rm(folder, { recursive: true, force: true });
  });

  expect(await readTitle(server.url)).toBe("0 before, now the weeks 10");
  expect(await readTitle(server.url)).toBe("1 before, now the weeks 10 and 11");
  expect(await readTitle(`${server.url}?hurry`)).toBe(
    "2 before, now the weeks 10 and 11 and 12, after 2 tries",
  );
  expect(await readTitle(`${server.url}?core=/none.wasm`)).toBe(
    "The canvas plan did not open: core.wasm did not load from /none.wasm. Give its address as coreUrl.",
  );
  expect(problems).toEqual([]);
});
