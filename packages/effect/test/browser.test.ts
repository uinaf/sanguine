import { mkdtemp, rm } from "node:fs/promises";
import { tmpdir } from "node:os";
import { join } from "node:path";

import { createServer } from "vite";
import { expect, onTestFinished, test } from "vite-plus/test";

import { readTitle } from "../../../tools/pack/test/page.ts";
import { signPass } from "../../access/src/pass.ts";
import { openAccess } from "../../server/src/access.ts";
import { openDoor } from "../../server/src/door.ts";
import { freePort } from "../../server/test/harness.ts";
import { openHost } from "../../server/src/host.ts";
import { listen } from "../../server/src/listen.ts";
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

test("two canvases of one page get their pass by name and id, also when it is renewed", async () => {
  const folder = await mkdtemp(join(tmpdir(), "sanguine-effect-"));
  const secret = "sanguine-getpass-secret-for-tests-32";
  const problems: Array<unknown> = [];
  const asked: Array<string> = [];

  const report: Parameters<typeof openHost>[0]["report"] = (problem) => {
    problems.push(problem);
  };

  const access = openAccess({ secrets: [secret], now: Date.now, report });

  const host = await openHost({
    ...{ file: join(folder, "canvas.db"), report, note: () => {} },
    passes: { ...access.passes, reach: "this_computer" },
  });

  const door = openDoor(host, access);
  const { port, close } = await listen(door, await freePort());

  const app = await createServer({
    ...{ root: join(import.meta.dirname, "page"), configFile: false, logLevel: "error" },
    ...{ appType: "mpa", cacheDir: join(folder, "vite") },
    resolve: { alias: { effect } },
    optimizeDeps: { noDiscovery: true },
    server: { host: "127.0.0.1", port: 0 },
    plugins: [
      {
        name: "passes",
        configureServer(server) {
          server.middlewares.use((request, response, next) => {
            const address = new URL(request.url ?? "/", "http://localhost");

            if (address.pathname !== "/pass") {
              next();

              return;
            }

            const name = address.searchParams.get("name") ?? "";
            const id = address.searchParams.get("id") ?? "";

            asked.push(`${name}:${id}`);

            const lastsSeconds = 5;
            const iat = Math.floor(Date.now() / 1000);

            void signPass({
              url: `http://localhost:${port}`,
              secrets: [secret],
              canvas: name,
              person: { id: "ann", name: "Ann" },
              can: ["view", "edit"],
              lastsSeconds,
              now: iat * 1000,
            }).then(
              (pass) => {
                response.setHeader("x-pass-end", String((iat + lastsSeconds) * 1000));
                response.end(pass);
              },
              (error: unknown) => {
                response.statusCode = 500;
                response.end(String(error));
              },
            );
          });
        },
      },
    ],
  });

  onTestFinished(async () => {
    await app.close();
    close();
    door.closeAllConnections();
    await host[Symbol.asyncDispose]();
    await rm(folder, { recursive: true, force: true });
  });
  await app.listen();

  const url = new URL("getpass.html", app.resolvedUrls?.local[0] ?? "");
  url.searchParams.set("server", `http://localhost:${port}`);

  const title = await readTitle(url.toString());
  const found = /^sockets=2 asked=(\d+)\/(\d+) got=(\d+)\/(\d+) weeks=9\/8$/u.exec(title);

  expect(title).toMatch(/^sockets=2 asked=\d+\/\d+ got=\d+\/\d+ weeks=9\/8$/u);
  expect(Number(found?.[1])).toBeGreaterThanOrEqual(2);
  expect(Number(found?.[2])).toBeGreaterThanOrEqual(2);
  expect(Number(found?.[3])).toBeGreaterThanOrEqual(2);
  expect(Number(found?.[4])).toBeGreaterThanOrEqual(2);
  expect(asked.filter((each) => each === "plan:a").length).toBeGreaterThanOrEqual(2);
  expect(asked.filter((each) => each === "other:b").length).toBeGreaterThanOrEqual(2);
  expect(asked.every((each) => each === "plan:a" || each === "other:b")).toBe(true);
  expect(problems).toEqual([]);
});
