import { strict as assert } from "node:assert";
import { execFileSync } from "node:child_process";
import { mkdir, mkdtemp, writeFile } from "node:fs/promises";
import { fileURLToPath } from "node:url";
import { parseArgs } from "node:util";
import { setTimeout as delay } from "node:timers/promises";
import { preview } from "astro";
import { loseWorker, observeWorker, recoverEdit } from "./worker-failure.ts";
import type { Page } from "playwright";
import type { BrowserName } from "../../../tools/browser.ts";
import { CouldNotRun, exit } from "../../../tools/exit.ts";
import { launchBrowser } from "../../../tools/launch.ts";
import { picture, type Picture } from "./website-drawing.ts";
import { play } from "./website-play.ts";
import { delayed, firstFrame, startup } from "./website-frames.ts";
import { compareStartup } from "./website-compare.ts";

const {
  values: { url, revision, red, compare },
} = parseArgs({
  options: {
    url: { type: "string" },
    revision: { type: "string" },
    red: { type: "string" },
    compare: { type: "boolean" },
  },
});

assert.equal(url === undefined, revision === undefined, "Supply --url and --revision together");

if (url !== undefined) {
  assert.ok(!compare, "Compare only local builds");
  assert.equal(red, undefined, "Red controls require a local build");
  const target = new URL(url);
  assert.equal(target.protocol, "https:");
  assert.equal(target.href, `${target.origin}/`);
}

if (red !== undefined) {
  assert.match(red, /^(missing|writer|revision|drop|mark|delay)$/u);
}

const root = fileURLToPath(new URL("../", import.meta.url));

const expected =
  revision ?? execFileSync("git", ["rev-parse", "HEAD"], { cwd: root, encoding: "utf8" }).trim();

assert.match(expected, /^[0-9a-f]{40}$/u);

const folder = fileURLToPath(new URL("../../../.sanguine/evidence/website/", import.meta.url));

await mkdir(folder, { recursive: true });

const evidence = await mkdtemp(`${folder}run-`);
const samples = [];
const delays = [];

process.stdout.write(`Website evidence: ${evidence}\n`);

async function launch(name: BrowserName) {
  const previous = process.env["SANGUINE_BROWSER"];
  process.env["SANGUINE_BROWSER"] = name;

  try {
    return await launchBrowser();
  } finally {
    if (previous === undefined) {
      delete process.env["SANGUINE_BROWSER"];
    } else {
      process.env["SANGUINE_BROWSER"] = previous;
    }
  }
}

async function fallback(page: Page) {
  const main = page.getByRole("main");
  const text = (await main.innerText()).replaceAll(/\s+/gu, " ");
  assert.match(text, /scripted agent.*40 strokes.*undo.*stays/iu);

  for (const name of ["Source", "Starter", "Server process-kill test"]) {
    const link = page.getByRole("link", { name, exact: true });
    await link.waitFor();
    const href = await link.getAttribute("href");
    assert.ok(href?.startsWith("https://github.com/uinaf/sanguine/") && href.includes(expected));
  }

  const marks = await picture(page, true);
  assert.equal(marks.length, 60);
  assert.equal(new Set(marks.map((mark) => mark.ink.d)).size, 60);
  assert.ok(marks.every(({ ink }, index) => ink.color === (index < 40 ? "white" : "red")));

  return marks;
}

const server =
  url === undefined ? await preview({ root, server: { host: "127.0.0.1", port: 0 } }) : undefined;

try {
  const target = new URL(url ?? `http://127.0.0.1:${server?.port}/`);

  const environment = server
    ? "local"
    : target.origin === "https://sanguine.build"
      ? "production"
      : "preview";

  for (const engine of ["chromium", "firefox", "webkit"] as const) {
    const browser = await launch(engine);

    try {
      let example: Picture = [];
      const cases = ["static", "keyboard", "mouse"];

      if (server) {
        cases.push("failure", "wide-failure");
      }

      for (const scenario of cases) {
        const width = scenario === "mouse" || scenario === "wide-failure" ? 1280 : 390;
        const failure = scenario.endsWith("failure");
        const prefix = `${evidence}/${engine}-${scenario}`;
        const reducedMotion = scenario === "keyboard" ? "reduce" : "no-preference";

        const page = await browser.newPage({
          javaScriptEnabled: scenario !== "static",
          reducedMotion,
          viewport: { width, height: 844 },
        });

        page.setDefaultTimeout(15_000);
        const errors: Array<string> = [];
        page.on("pageerror", (error) => errors.push(error.message));

        const report = {
          environment,
          url: target.href,
          expected,
          red,
          engine,
          reducedMotion,
          version: browser.version(),
          scenario,
          width,
          errors,
          prefix,
        };

        await page.context().tracing.start({ screenshots: true, snapshots: true });
        const loading = Promise.withResolvers<void>();

        try {
          let blocked = false;

          const core = /\/core[-.][^/]*\.wasm$/u;

          if (failure) {
            await observeWorker(page);
            await page.route(
              core,
              async (route) => {
                await loading.promise;
                blocked = true;
                await route.abort();
              },
              { times: 1 },
            );
          } else if (scenario !== "static") {
            await firstFrame(page);

            if (red === "delay") {
              await page.route(
                core,
                async (route) => {
                  await delay(2000);
                  await route.continue();
                },
                { times: 1 },
              );
            }
          }

          const start = performance.now();
          const response = await page.goto(target.href, { waitUntil: "domcontentloaded" });
          assert.equal(response?.status(), 200);
          assert.equal(response?.request().redirectedFrom(), null);
          assert.equal(page.url(), target.href);
          const actual = await page.locator('meta[name="revision"]').getAttribute("content");
          Object.assign(report, { revision: actual });
          assert.equal(
            actual,
            red === "revision" ? "0".repeat(40) : expected,
            `Website revision: ${actual}, expected ${red === "revision" ? "wrong revision" : expected}`,
          );

          const ready = page
            .getByRole("button", { name: "Draw with agent" })
            .and(page.locator(":enabled"));

          if (failure) {
            await page
              .locator("#loading")
              .filter({ hasText: /Opening a private canvas/u })
              .waitFor();
            await fallback(page);
            const held = await delayed(page);
            await page.screenshot({ path: `${prefix}-loading.png`, fullPage: true });
            loading.resolve();
            await page
              .locator("#loading")
              .filter({ hasText: /unavailable/iu })
              .waitFor();
            assert.ok(blocked, "No core request was blocked");
            await fallback(page);
            const unavailable = await delayed(page);
            await page.screenshot({ path: `${prefix}-unavailable.png`, fullPage: true });
            await page.getByRole("button", { name: "Try again" }).click();
            await ready.waitFor();
            await page.locator("#loading").waitFor({ state: "hidden" });
            assert.equal((await picture(page)).length, 20);
            const retry = await delayed(page);
            const geometry = { held, unavailable, retry };
            Object.assign(report, geometry);
            delays.push({ engine, width, ...geometry });

            if (scenario === "failure") {
              await recoverEdit(page);
              await loseWorker(page, prefix);
            }
          } else if (scenario === "static") {
            example = await fallback(page);
          } else {
            await ready.waitFor();
            const readyMs = Math.round(performance.now() - start);
            await page.locator("#loading").waitFor({ state: "hidden" });
            const metrics = await startup(page);
            Object.assign(report, { readyMs, ...metrics });
            const intervalsMs = await play(page, scenario === "keyboard", prefix, example, red);
            Object.assign(report, { intervalsMs });
            samples.push({
              engine,
              version: browser.version(),
              width,
              readyMs,
              ...metrics,
              intervalsMs,
            });
          }

          assert.deepEqual(errors, []);
          assert.ok(
            await page.evaluate(() => document.documentElement.scrollWidth <= innerWidth),
            "Horizontal overflow",
          );
          const requests = await page.requests();

          const sizes = await Promise.all(
            requests.filter((r) => /^https?:/u.test(r.url()) && !r.failure()).map((r) => r.sizes()),
          );

          Object.assign(report, { bodyBytes: sizes.reduce((n, s) => n + s.responseBodySize, 0) });
          await page.screenshot({ path: `${prefix}.png`, fullPage: true });
          await page.context().tracing.stop();
          process.stdout.write(`${JSON.stringify(report)}\n`);
        } catch (error) {
          Object.assign(report, { failure: error instanceof Error ? error.stack : String(error) });
          await Promise.allSettled([
            page.screenshot({ path: `${prefix}-failure.png`, fullPage: true }),
            page.context().tracing.stop({ path: `${prefix}.zip` }),
          ]);
          throw error;
        } finally {
          loading.resolve();
          await writeFile(`${prefix}.json`, JSON.stringify(report, null, 2));
          await page.close();
        }
      }
    } finally {
      await browser.close();
    }
  }

  await writeFile(
    `${evidence}/baseline.json`,
    JSON.stringify({ revision: expected, samples, delays }, null, 2),
  );

  if (compare || red === "delay") {
    compareStartup(samples);
  }
} catch (error) {
  if (!Error.isError(error) || error.name !== CouldNotRun.name) {
    throw error;
  }

  process.stderr.write(`${error.message}\n`);
  process.exitCode = exit.couldNotRun;
} finally {
  await server?.stop();
}
