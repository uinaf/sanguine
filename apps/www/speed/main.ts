import { mkdir, readFile, rm, writeFile } from "node:fs/promises";
import { dirname, join } from "node:path";
import { setTimeout as patience } from "node:timers/promises";
import { parseArgs } from "node:util";

import type { BrowserContext, Page } from "playwright";
import { array, parse, parseJson, pipe, string } from "valibot";

import { CouldNotRun, exit, runMain } from "../../../tools/exit.ts";
import { launchBrowser } from "../../../tools/launch.ts";
import { eraseOwn } from "./cleanup.ts";
import { collect, printTable } from "./collect.ts";
import {
  instrument,
  requireFrames,
  waitNewMark,
  writerOf,
  waitPeerAt,
  waitTrailClear,
} from "./probe.ts";
import { sleep, strokeCount } from "./shared.ts";
import type { Cleanup, Row } from "./shared.ts";

const usage = `node apps/www/speed/main.ts --from <site>

Needs ACCESS_TOKEN, the token of Cloudflare Access. Draws five strokes in one page, measures
them in another, erases the strokes again and prints one table in milliseconds and frames/s.`;

const viewport = { width: 1280, height: 844 };
const movesPerStroke = 120;
const strokeMs = 1500;
const startX = 260;
const endX = 960;
const firstY = 220;
const rowGap = 95;
const cookieName = "CF_Authorization";
const profileName = "__Host-sanguine-profile";

const Profiles = pipe(string(), parseJson(), array(string()));

const profilesOf = ({ host }: URL) =>
  join(import.meta.dirname, "../../../.sanguine/speed", `${host.replace(":", "-")}.json`);

const readProfiles = (url: URL): Promise<ReadonlyArray<string>> =>
  readFile(profilesOf(url), "utf8")
    .then((text) => parse(Profiles, text))
    .catch(() => []);

async function keepProfiles(url: URL, contexts: ReadonlyArray<BrowserContext>): Promise<void> {
  const cookies = (await Promise.all(contexts.map((context) => context.cookies(url.href)))).flat();
  const values = cookies.filter(({ name }) => name === profileName).map(({ value }) => value);

  await mkdir(dirname(profilesOf(url)), { recursive: true });
  await writeFile(profilesOf(url), JSON.stringify(values), { mode: 0o600 });
}

async function markIds(page: Page): Promise<Array<string>> {
  return page.evaluate(() =>
    Array.from(
      document.querySelectorAll("#paper [data-mark]"),
      (node) => node.getAttribute("data-mark") ?? "",
    ),
  );
}

async function waitReady(page: Page): Promise<void> {
  await page.locator("#controls:not([inert])").waitFor({ state: "attached" });
  await page
    .locator("#save")
    .filter({ hasText: /^Saved$/u })
    .waitFor();
}

async function welcome(page: Page, name: string): Promise<string> {
  const joined = Promise.withResolvers<string>();
  page.on("websocket", (socket) => {
    socket.on("framereceived", ({ payload }) => {
      const match = /"joined"\s*:\s*"([^"]+)"/u.exec(String(payload));

      if (match?.[1] !== undefined) {
        joined.resolve(match[1]);
      }
    });
  });

  return Promise.race([
    joined.promise,
    patience(30_000, undefined, { ref: false }).then(() => {
      throw new Error(`The ${name} page never got its cursor welcome`);
    }),
  ]);
}

async function measure(from: string): Promise<number> {
  const accessToken = process.env["ACCESS_TOKEN"];

  if (accessToken === undefined || accessToken === "") {
    throw new CouldNotRun("ACCESS_TOKEN is missing");
  }

  let url: URL;

  try {
    url = new URL(from);
  } catch {
    throw new CouldNotRun("--from must be an address such as https://canvas.example.com");
  }

  const { origin } = url;
  const isLocal = url.hostname === "localhost";

  if (url.protocol !== "https:") {
    throw new CouldNotRun("--from must begin with https, because the token goes there");
  }

  const browser = await launchBrowser();
  const created: Array<string> = [];
  let first: Page | undefined;
  let second: Page | undefined;
  let down = false;
  let writer = "";
  let beforeUp: ReadonlyArray<string>;
  let rows: Array<Row> | undefined;
  let failed: unknown;
  let cleanup: Cleanup = { ok: true, failed: [] };

  try {
    if (!isLocal) {
      await requireFrames(await browser.newPage());
    }

    const known = await readProfiles(url);
    const contextOne = await browser.newContext({ ignoreHTTPSErrors: isLocal, viewport });
    const contextTwo = await browser.newContext({ ignoreHTTPSErrors: isLocal, viewport });

    for (const [index, context] of [contextOne, contextTwo].entries()) {
      const profile = known[index];
      const own = { url: origin, httpOnly: true, secure: true };

      await context.addCookies([
        { ...own, name: cookieName, value: accessToken },
        ...(profile === undefined ? [] : [{ ...own, name: profileName, value: profile }]),
      ]);
    }

    first = await contextOne.newPage();
    second = await contextTwo.newPage();
    const firstWelcome = welcome(first, "first");
    const secondWelcome = welcome(second, "second");

    for (const page of [first, second]) {
      page.setDefaultTimeout(30_000);
      const answer = await page.goto(url.href);

      if (answer?.status() === 403 && /^This profile belongs to/u.test(await answer.text())) {
        await rm(profilesOf(url), { force: true });
        throw new CouldNotRun("The site does not know the profiles of the last run. Run it again.");
      }

      if (answer?.status() !== 200) {
        throw new Error(`The page answered ${answer?.status()}`);
      }
    }

    await keepProfiles(url, [contextOne, contextTwo]);
    await Promise.all([waitReady(first), waitReady(second)]);
    const tab = await firstWelcome;
    await secondWelcome;
    await Promise.all([instrument(first, tab), instrument(second, tab)]);

    for (let index = 0; index < strokeCount; index += 1) {
      const y = firstY + index * rowGap;
      const start = { x: startX, y };
      const end = { x: endX, y };
      await first.mouse.move(start.x, start.y);

      const hover = await first.evaluate(() => {
        const last = window.__speed?.moves.at(-1);

        return last === undefined ? null : { x: last.x, y: last.y };
      });

      if (hover === null) {
        throw new Error(`Stroke ${index + 1}: page 1 recorded no pointer move`);
      }

      await waitPeerAt(second, tab, hover, index + 1);
      await waitTrailClear(second, tab, index + 1);
      writer = await writerOf(second, tab);
      await first.mouse.down();
      down = true;
      const began = performance.now();

      for (let move = 1; move <= movesPerStroke; move += 1) {
        const wanted = began + (strokeMs * move) / movesPerStroke;
        const wait = wanted - performance.now();

        await sleep(Math.max(0, wait));
        const at = move / movesPerStroke;
        await first.mouse.move(start.x + (end.x - start.x) * at, start.y + (end.y - start.y) * at);
      }

      beforeUp = await markIds(first);
      await first.mouse.up();
      down = false;
      const id = await waitNewMark(first, writer, beforeUp);
      created.push(id);
      await second.waitForFunction(
        (id) => document.querySelector(`#paper [data-mark="${CSS.escape(id)}"]`) !== null,
        id,
        { timeout: 15_000 },
      );
      await first
        .locator("#save")
        .filter({ hasText: /^Saved$/u })
        .waitFor({ timeout: 15_000 });
      await waitTrailClear(second, tab, index + 1);
    }

    await first.evaluate(
      () =>
        new Promise<void>((resolve) => {
          requestAnimationFrame(() => {
            requestAnimationFrame(() => {
              resolve();
            });
          });
        }),
    );

    const firstState = await first.evaluate(() => window.__speed);
    const secondState = await second.evaluate(() => window.__speed);

    if (!firstState) {
      throw new Error("The first page has no measurements");
    }

    if (!secondState) {
      throw new Error("The second page has no measurements");
    }

    rows = collect(firstState, secondState, tab, created);
  } catch (error) {
    failed = error;

    if (down && first !== undefined && !first.isClosed()) {
      try {
        beforeUp = await markIds(first);
        await first.mouse.up();
        const id = await waitNewMark(first, writer, beforeUp);

        if (!created.includes(id)) {
          created.push(id);
        }
      } catch {}
    }
  } finally {
    if (first !== undefined) {
      cleanup = await eraseOwn(first, second ?? first, created).catch((error: unknown) => ({
        ok: false,
        failed: created,
        why: error instanceof Error ? error.message : "cleanup failed",
      }));
    }

    await browser.close();
  }

  if (failed !== undefined) {
    if (!cleanup.ok) {
      process.stderr.write(
        `could not erase its strokes: ${cleanup.why ?? cleanup.failed.join(", ")}\n`,
      );
    }

    throw failed instanceof Error ? failed : new Error(String(failed));
  }

  if (rows !== undefined) {
    printTable(rows);
  }

  if (!cleanup.ok) {
    process.stderr.write(
      `could not erase ${cleanup.failed.length > 0 ? cleanup.failed.join(", ") : "its strokes"}${cleanup.why === undefined ? "" : `: ${cleanup.why}`}\n`,
    );

    return exit.failed;
  }

  return exit.ok;
}

await runMain(async () => {
  const { values } = parseArgs({ allowPositionals: false, options: { from: { type: "string" } } });

  if (values.from === undefined) {
    throw new CouldNotRun(usage);
  }

  return measure(values.from);
});
