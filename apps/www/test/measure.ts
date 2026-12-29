import { strict as assert } from "node:assert";
import { execFileSync } from "node:child_process";
import { mkdir, mkdtemp, rm } from "node:fs/promises";
import { join, resolve } from "node:path";
import { setTimeout as wait } from "node:timers/promises";
import { chromium, type Browser, type Page } from "playwright";
import { sampleMs, staleMs } from "../../../lab/multi/limits.ts";
import { timeline } from "../../../lab/multi/measure.ts";
import { rehearsal } from "../../../lab/multi/server.ts";
import { joinRoom, site } from "./measure-site.ts";
import { picture } from "./website-drawing.ts";

const moves = [
  [544, 198],
  [576, 166],
  [608, 198],
  [640, 230],
] as const;

async function watch(page: Page, writer: boolean, author: string) {
  await page.evaluate(
    ({ writer, tip, author }) => {
      const paper = document.querySelector<SVGSVGElement>("#paper");
      const matrix = paper?.getScreenCTM();

      if (!paper || !matrix) {
        throw new Error("Missing drawing");
      }

      const [x, y] = tip;
      const visible = { opacityProperty: true, visibilityProperty: true };
      let preview = false;

      if (writer) {
        paper.addEventListener(
          "pointermove",
          (event) => {
            if (event.buttons === 1 && event.clientX === x && event.clientY === y) {
              performance.mark("ink:move");
            }
          },
          true,
        );
        paper.addEventListener("pointerup", () => performance.mark("ink:release"), true);
      }

      const observer = new MutationObserver(() => {
        if (!preview) {
          const line = paper.querySelector<SVGGeometryElement>(
            writer
              ? ':scope > g > path[pointer-events="none"]'
              : "[data-peer] polyline[data-preview]",
          );

          if (line?.checkVisibility(visible) && line.getTotalLength() > 0) {
            const end = line.getPointAtLength(line.getTotalLength()).matrixTransform(matrix);

            if (Math.hypot(end.x - x, end.y - y) < 1) {
              performance.mark(writer ? "ink:local" : "ink:remote");
              preview = true;
            }
          }
        }

        const committed = paper.querySelector(
          `g[data-mark][data-writer="${CSS.escape(author)}"] path[data-ink]`,
        );

        if (
          writer
            ? committed && document.querySelector("#save")?.textContent === "Saved"
            : committed?.checkVisibility(visible)
        ) {
          performance.mark(writer ? "ink:saved" : "ink:committed");
          observer.disconnect();
        }
      });

      observer.observe(document.body, { attributes: true, childList: true, subtree: true });
    },
    { writer, tip: moves[3], author },
  );
}

async function allowPaint(page: Page, name: string) {
  await page.waitForFunction((key) => performance.getEntriesByName(key).length > 0, `ink:${name}`);
  await page.evaluate(
    () =>
      new Promise<void>((done) => {
        requestAnimationFrame(() => requestAnimationFrame(() => done()));
      }),
  );
}

async function showCursor(from: Page, to: Page, id: string, x: number, y: number) {
  const cursor = to.locator(`[data-peer="${id}"]`);
  const deadline = performance.now() + staleMs;

  do {
    await from.mouse.move(x, y);
    await wait(sampleMs);

    if (await cursor.isVisible()) {
      return;
    }
  } while (performance.now() < deadline);

  throw new Error("The other visitor did not receive the cursor");
}

async function observe(browser: Browser, url: string, delayMs: number, active: boolean) {
  await using cleanup = new AsyncDisposableStack();
  const errors: Array<string> = [];

  async function profile() {
    const page = await browser.newPage({ viewport: { width: 1280, height: 844 } });
    cleanup.defer(() => page.close());
    page.on("pageerror", (error) => errors.push(error.message));

    return page;
  }

  const writer = await profile();
  const reader = await profile();

  if (delayMs) {
    await writer.routeWebSocket("**/presence", (socket) => {
      const server = socket.connectToServer();
      socket.onMessage((data) => {
        const pending = setTimeout(() => server.send(data), delayMs);
        cleanup.defer(() => clearTimeout(pending));
      });
    });
  }

  const peer = await joinRoom(reader, url);
  const author = await joinRoom(writer, url);
  assert.ok(author && peer && author !== peer);

  await showCursor(reader, writer, peer, 520, 190);
  await showCursor(writer, reader, author, 512, 166);
  const artists = active ? ["Pip", "Moss", "Orbit"] : [];

  const paths = (name: string) =>
    reader.locator(`g[data-mark][data-writer="${name}"] path[data-ink]`);

  for (const name of artists) {
    const status = await reader.evaluate(
      async (name) =>
        (await fetch("/artists", { method: "POST", headers: { "X-Artist": name } })).status,
      name,
    );

    assert.equal(status, 202);
  }

  await Promise.all(
    artists.map((name) => paths(name).first().waitFor({ state: "attached", timeout: 5000 })),
  );

  const human = async (page: Page) =>
    (await picture(page)).filter((mark) => !artists.includes(mark.writer));

  await watch(writer, true, author);
  await watch(reader, false, author);
  const session = await browser.newBrowserCDPSession();
  cleanup.defer(() => session.detach());
  const trace = timeline();
  session.on("Tracing.dataCollected", ({ value }) => trace.collect(value));
  await session.send("Tracing.start", { categories: "devtools.timeline,blink.user_timing" });
  await writer.mouse.down();

  for (const [x, y] of moves) {
    await writer.mouse.move(x, y);
  }

  await Promise.all([allowPaint(writer, "local"), allowPaint(reader, "remote")]);
  assert.deepEqual(await human(reader), []);
  await writer.mouse.up();
  await Promise.all([allowPaint(writer, "saved"), allowPaint(reader, "committed")]);
  const done = Promise.withResolvers<void>();
  session.once("Tracing.tracingComplete", () => done.resolve());
  await session.send("Tracing.end");
  await done.promise;
  const marks = await human(writer);
  assert.equal(marks.length, 1);
  assert.equal(marks[0]?.writer, author);
  assert.deepEqual(await human(reader), marks);
  await Promise.all(
    artists.map(async (name) => {
      const count = await paths(name).count();
      await paths(name).nth(count).waitFor({ state: "attached", timeout: 5000 });
    }),
  );
  assert.deepEqual(errors, []);

  return trace.report();
}

const root = resolve(import.meta.dirname, "../../..");
const revision = execFileSync("git", ["rev-parse", "HEAD"], { cwd: root, encoding: "utf8" }).trim();
const dirty = execFileSync("git", ["status", "--porcelain"], { cwd: root }).length > 0;
await using cleanup = new AsyncDisposableStack();

await mkdir(join(root, ".sanguine"), { recursive: true });

const dir = await mkdtemp(join(root, ".sanguine/measure-"));

cleanup.defer(() => rm(dir, { force: true, recursive: true }));

const { html, assets } = await site(join(dir, "site"));
const browser = await chromium.launch();

cleanup.defer(() => browser.close());

async function run(delayMs: number, active = false) {
  await using server = await rehearsal(join(dir, `${delayMs}-${active}.db`), html, assets);
  const times = await observe(browser, server.url, delayMs, active);
  process.stdout.write(
    `${JSON.stringify({ revision, dirty, chromium: browser.version(), delayMs, proceduralArtists: active ? 3 : 0, ...times })}\n`,
  );

  return times;
}

const artistsFirst = process.argv.includes("--artists-first");

if (artistsFirst) {
  await run(0, true);
}

const baseline = await run(0);
const delayMs = 500;
const delayed = await run(delayMs);

assert.ok(
  delayed.remoteUnfinished.domMs - baseline.remoteUnfinished.domMs > delayMs / 2 &&
    delayed.remoteUnfinished.nextPaintEndMs - baseline.remoteUnfinished.nextPaintEndMs >
      delayMs / 2,
  "Unfinished ink did not register the presence delay",
);

if (!artistsFirst) {
  await run(0, true);
}
