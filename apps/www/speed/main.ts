import { parseArgs } from "node:util";

import type { Page } from "playwright";
import { parse, string } from "valibot";

import { CouldNotRun, exit, runMain } from "../../../tools/exit.ts";
import { launchBrowser } from "../../../tools/launch.ts";

declare global {
  interface Window {
    __speed1?: Page1State;
    __speed2?: Page2State;
    __speedTab?: string;
  }
}

const usage = `node apps/www/speed/main.ts --from <site>

Needs ACCESS_TOKEN, the token of Cloudflare Access. Draws five strokes in one page, measures
them in another, erases the strokes again and prints one table in milliseconds and frames/s.`;

type Point = { readonly x: number; readonly y: number };

type PointerRecord = {
  readonly t: number;
  readonly x: number;
  readonly y: number;
  readonly dx: number;
  readonly dy: number;
};

type InkEvent = { readonly t: number; readonly dx: number; readonly dy: number };

type FrameEvent = { readonly ink: number; readonly t: number };

type Page1State = {
  readonly downs: Array<PointerRecord>;
  readonly ups: Array<PointerRecord>;
  readonly moves: Array<PointerRecord>;
  readonly ink: Array<InkEvent>;
  readonly frames: Array<FrameEvent>;
};

type CursorEvent = {
  readonly t: number;
  readonly tab: string;
  readonly x: number;
  readonly y: number;
};

type TrailEvent = { readonly t: number; readonly tab: string; readonly points: number };

type MarkEvent = { readonly t: number; readonly id: string };

type Page2State = {
  readonly cursors: Array<CursorEvent>;
  readonly trails: Array<TrailEvent>;
  readonly marks: Array<MarkEvent>;
};

type Summary = { readonly median: number; readonly p95: number; readonly worst: number };

type Row = {
  readonly name: string;
  readonly values: ReadonlyArray<number>;
  readonly higherIsBetter?: boolean;
};

const viewport = { width: 1280, height: 844 };
const strokeCount = 5;
const movesPerStroke = 120;
const strokeMs = 1500;
const startX = 260;
const endX = 960;
const firstY = 220;
const rowGap = 95;
const cookieName = "CF_Authorization";

const sleep = (ms: number) =>
  new Promise<void>((resolve) => {
    setTimeout(resolve, ms);
  });

const cell = (value: number) => value.toFixed(2).padStart(10);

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

async function screenToDrawing(page: Page, point: Point): Promise<Point> {
  return page.evaluate(({ x, y }) => {
    const paper = document.querySelector<SVGSVGElement>("#paper");
    const matrix = paper?.getScreenCTM()?.inverse();

    if (!matrix) {
      throw new Error("The drawing has no matrix");
    }

    const at = new DOMPoint(x, y).matrixTransform(matrix);

    return { x: at.x, y: at.y };
  }, point);
}

async function instrumentPage1(page: Page): Promise<void> {
  await page.evaluate(() => {
    const paper = document.querySelector<SVGSVGElement>("#paper");

    if (!paper) {
      throw new Error("Missing #paper");
    }

    const origin = performance.timeOrigin;
    const now = () => origin + performance.now();

    type Recorded = {
      readonly t: number;
      readonly x: number;
      readonly y: number;
      readonly dx: number;
      readonly dy: number;
    };

    const downs: Array<Recorded> = [];
    const ups: Array<Recorded> = [];
    const moves: Array<Recorded> = [];
    const ink: Array<{ readonly t: number; readonly dx: number; readonly dy: number }> = [];
    const frames: Array<{ readonly ink: number; readonly t: number }> = [];
    const state = { downs, ups, moves, ink, frames };

    window.__speed1 = state;

    const elementNode = Node.ELEMENT_NODE;
    const isElement = (node: Node): node is Element => node.nodeType === elementNode;
    const inside = (event: PointerEvent) => event.composedPath().includes(paper);

    const drawing = (event: PointerEvent) => {
      const matrix = paper.getScreenCTM();

      if (!matrix) {
        return { x: 0, y: 0 };
      }

      const point = new DOMPoint(event.clientX, event.clientY).matrixTransform(matrix.inverse());

      return { x: point.x, y: point.y };
    };

    const record = (event: PointerEvent, list: Array<Recorded>) => {
      if (event.pointerType !== "mouse" || !inside(event)) {
        return;
      }

      const at = drawing(event);

      list.push({ t: now(), x: event.clientX, y: event.clientY, dx: at.x, dy: at.y });
    };

    window.addEventListener("pointerdown", (event) => record(event, state.downs), true);
    window.addEventListener("pointerup", (event) => record(event, state.ups), true);
    window.addEventListener("pointermove", (event) => record(event, state.moves), true);

    const observer = new MutationObserver((records) => {
      for (const record of records) {
        if (record.type !== "attributes" || record.attributeName !== "d") {
          continue;
        }

        const target = record.target;

        if (!isElement(target) || target.localName !== "path") {
          continue;
        }

        if (
          target.hasAttribute("data-ink") ||
          target.closest("[data-mark], #origin, #example") !== null
        ) {
          continue;
        }

        const d = target.getAttribute("d") ?? "";
        const at = d.lastIndexOf("L");

        if (at < 0) {
          continue;
        }

        const [x, y] = d
          .slice(at + 1)
          .split(" ")
          .map(Number);

        if (!Number.isFinite(x) || !Number.isFinite(y)) {
          continue;
        }

        const index = state.ink.length;

        state.ink.push({ t: now(), dx: x ?? 0, dy: y ?? 0 });
        requestAnimationFrame(() => {
          state.frames.push({ ink: index, t: now() });
        });
      }
    });

    observer.observe(paper, {
      subtree: true,
      attributes: true,
      attributeFilter: ["d"],
    });
  });
}

async function instrumentPage2(page: Page): Promise<void> {
  await page.evaluate(() => {
    const peers = document.querySelector("#peers");
    const paper = document.querySelector("#paper");

    if (!peers || !paper) {
      throw new Error("Missing the drawing");
    }

    const origin = performance.timeOrigin;
    const now = () => origin + performance.now();

    const cursors: Array<{
      readonly t: number;
      readonly tab: string;
      readonly x: number;
      readonly y: number;
    }> = [];

    const trails: Array<{ readonly t: number; readonly tab: string; readonly points: number }> = [];
    const markEvents: Array<{ readonly t: number; readonly id: string }> = [];
    const state = { cursors, trails, marks: markEvents };

    window.__speed2 = state;

    const elementNode = Node.ELEMENT_NODE;
    const isElement = (node: Node): node is Element => node.nodeType === elementNode;
    const peerSelector = "g[data-peer]";

    const tabOf = (node: Element): string | undefined => {
      if (node.matches(peerSelector)) {
        return node.getAttribute("data-peer") ?? undefined;
      }

      for (let next = node.nextElementSibling; next; next = next.nextElementSibling) {
        if (next.matches(peerSelector)) {
          return next.getAttribute("data-peer") ?? undefined;
        }
      }

      return undefined;
    };

    const translatePattern = /translate\(\s*([-+0-9.eE]+)[ ,]+([-+0-9.eE]+)\s*\)/u;

    const transform = (text: string) => {
      const match = translatePattern.exec(text);

      return match ? { x: Number(match[1]), y: Number(match[2]) } : undefined;
    };

    const observer = new MutationObserver((records) => {
      for (const record of records) {
        if (record.type !== "attributes") {
          continue;
        }

        const target = record.target;

        if (!isElement(target)) {
          continue;
        }

        if (record.attributeName === "transform" && target.matches("g[data-peer]")) {
          const tab = target.getAttribute("data-peer");
          const at = transform(target.getAttribute("transform") ?? "");

          if (tab && at) {
            state.cursors.push({ t: now(), tab, ...at });
          }
        } else if (record.attributeName === "points") {
          const tab = tabOf(target);

          if (tab) {
            const points = (target.getAttribute("points") ?? "")
              .trim()
              .split(/\s+/u)
              .filter(Boolean).length;

            state.trails.push({ t: now(), tab, points });
          }
        }
      }
    });

    observer.observe(peers, {
      subtree: true,
      attributes: true,
      attributeFilter: ["transform", "points"],
    });

    const markObserver = new MutationObserver((records) => {
      for (const record of records) {
        for (const node of record.addedNodes) {
          if (!isElement(node)) {
            continue;
          }

          const found = node.matches("[data-mark]")
            ? [node]
            : Array.from(node.querySelectorAll("[data-mark]"));

          for (const mark of found) {
            const id = mark.getAttribute("data-mark");

            if (id !== null) {
              state.marks.push({ t: now(), id });
            }
          }
        }
      }
    });

    markObserver.observe(paper, { subtree: true, childList: true });
  });
}

async function waitPeerAt(page: Page, tab: string, at: Point, tolerance = 1): Promise<void> {
  await page.waitForFunction(
    ({ tab, x, y, tolerance }) => {
      const cursor = document.querySelector(`#peers g[data-peer="${CSS.escape(tab)}"]`);

      const match = /translate\(\s*([-+0-9.eE]+)[ ,]+([-+0-9.eE]+)\s*\)/u.exec(
        cursor?.getAttribute("transform") ?? "",
      );

      if (!match) {
        return false;
      }

      return Math.hypot(Number(match[1]) - x, Number(match[2]) - y) <= tolerance;
    },
    { tab, ...at, tolerance },
    { timeout: 10_000, polling: "raf" },
  );
  await sleep(80);
}

async function waitTrailClear(page: Page, tab: string): Promise<void> {
  await page.waitForFunction(
    (tab) => {
      const cursor = document.querySelector(`#peers g[data-peer="${CSS.escape(tab)}"]`);

      if (!cursor) {
        return true;
      }

      const trail = cursor.previousElementSibling;

      if (!trail || trail.localName !== "polyline") {
        return true;
      }

      return (trail.getAttribute("points") ?? "").trim() === "";
    },
    tab,
    { timeout: 10_000, polling: "raf" },
  );
}

async function waitNewMark(page: Page, before: ReadonlyArray<string>): Promise<string> {
  const handle = await page.waitForFunction(
    (before) =>
      Array.from(
        document.querySelectorAll("#paper [data-mark]"),
        (node) => node.getAttribute("data-mark") ?? "",
      ).find((id) => id !== "" && !before.includes(id)) ?? null,
    before,
    { timeout: 15_000 },
  );

  return parse(string(), await handle.jsonValue());
}

async function eraseOwn(
  first: Page,
  second: Page,
  ids: ReadonlyArray<string>,
): Promise<{
  readonly ok: boolean;
  readonly failed: ReadonlyArray<string>;
  readonly why?: string;
}> {
  if (ids.length === 0) {
    return { ok: true, failed: [] };
  }

  if (first.isClosed()) {
    return { ok: false, failed: ids, why: "the page is closed" };
  }

  const failed: Array<string> = [];

  try {
    await first.locator('[data-tool="select"]').click();
  } catch (error) {
    return {
      ok: false,
      failed: ids,
      why: error instanceof Error ? error.message : "could not choose the select tool",
    };
  }

  for (const id of ids) {
    const exists = await first.evaluate(
      (id) => document.querySelector(`#paper [data-mark="${CSS.escape(id)}"]`) !== null,
      id,
    );

    if (!exists) {
      continue;
    }

    let deleted = false;

    for (const fraction of [0.5, 0.25, 0.75, 0.1, 0.9]) {
      const point = await first.evaluate(
        ({ id, fraction }) => {
          const path = document.querySelector<SVGPathElement>(
            `#paper [data-mark="${CSS.escape(id)}"] [data-ink]`,
          );

          const matrix = path?.getScreenCTM();

          if (!path || !matrix || path.getTotalLength() === 0) {
            return null;
          }

          const at = path
            .getPointAtLength(path.getTotalLength() * fraction)
            .matrixTransform(matrix);

          return { x: at.x, y: at.y };
        },
        { id, fraction },
      );

      if (!point) {
        continue;
      }

      await first.mouse.click(point.x, point.y);

      const selected = await first.evaluate(
        (id) =>
          document
            .querySelector(`#paper [data-mark="${CSS.escape(id)}"]`)
            ?.getAttribute("aria-pressed") === "true",
        id,
      );

      if (!selected) {
        await first.keyboard.press("Escape");
        continue;
      }

      await first.keyboard.press("Delete");

      try {
        await first.waitForFunction(
          (id) => document.querySelector(`#paper [data-mark="${CSS.escape(id)}"]`) === null,
          id,
          { timeout: 10_000 },
        );
        deleted = true;
      } catch {
        deleted = false;
      }

      break;
    }

    if (!deleted) {
      failed.push(id);
    }
  }

  if (failed.length > 0) {
    return { ok: false, failed };
  }

  try {
    await first
      .locator("#save")
      .filter({ hasText: /^Saved$/u })
      .waitFor({ timeout: 15_000 });

    if (!second.isClosed()) {
      await second.waitForFunction(
        (ids) =>
          ids.every(
            (id) => document.querySelector(`#paper [data-mark="${CSS.escape(id)}"]`) === null,
          ),
        ids,
        { timeout: 15_000 },
      );
    }
  } catch (error) {
    return {
      ok: false,
      failed: [],
      why: error instanceof Error ? error.message : "the erasure was not saved",
    };
  }

  return { ok: true, failed: [] };
}

function percentile(sorted: ReadonlyArray<number>, q: number): number {
  const at = (sorted.length - 1) * q;
  const low = Math.floor(at);
  const high = Math.ceil(at);
  const a = sorted[low] ?? 0;
  const b = sorted[high] ?? a;

  return a + (b - a) * (at - low);
}

function summarize(values: ReadonlyArray<number>, higherIsBetter = false): Summary {
  const sorted = [...values].sort((a, b) => a - b);

  return {
    median: percentile(sorted, 0.5),
    p95: percentile(sorted, 0.95),
    worst: higherIsBetter ? (sorted[0] ?? 0) : (sorted.at(-1) ?? 0),
  };
}

function project(
  point: Point,
  start: Point,
  end: Point,
): { readonly along: number; readonly off: number } {
  const vx = end.x - start.x;
  const vy = end.y - start.y;
  const length = Math.hypot(vx, vy);

  if (length === 0) {
    return { along: 0, off: Number.POSITIVE_INFINITY };
  }

  const px = point.x - start.x;
  const py = point.y - start.y;

  return {
    along: (px * vx + py * vy) / (length * length),
    off: Math.abs(px * vy - py * vx) / length,
  };
}

function collect(
  first: Page1State,
  second: Page2State,
  tab: string,
  ids: ReadonlyArray<string>,
): Array<Row> {
  const ownDom: Array<number> = [];
  const ownFrame: Array<number> = [];
  const peerAtMove: Array<number> = [];
  const lineShown: Array<number> = [];
  const strokeSaved: Array<number> = [];
  const frameRates: Array<number> = [];
  const longestGaps: Array<number> = [];

  if (first.downs.length !== strokeCount || first.ups.length !== strokeCount) {
    throw new Error(
      `Expected ${strokeCount} strokes, saw ${first.downs.length} downs and ${first.ups.length} ups`,
    );
  }

  const frames = new Map(first.frames.map(({ ink, t }) => [ink, t]));
  const cursors = second.cursors.filter((event) => event.tab === tab);
  const trails = second.trails.filter((event) => event.tab === tab);

  for (let index = 0; index < strokeCount; index += 1) {
    const down = first.downs[index];
    const up = first.ups[index];
    const id = ids[index];

    if (!down || !up || id === undefined) {
      throw new Error(`Missing data for stroke ${index + 1}`);
    }

    const moves = first.moves.filter((move) => move.t >= down.t && move.t <= up.t);

    if (moves.length === 0) {
      throw new Error(`Stroke ${index + 1} has no pointer moves`);
    }

    for (const move of moves) {
      const inkIndex = first.ink.findIndex((event) => {
        if (event.t < move.t - 0.5) {
          return false;
        }

        return Math.hypot(event.dx - move.dx, event.dy - move.dy) <= 1;
      });

      if (inkIndex < 0) {
        continue;
      }

      const ink = first.ink[inkIndex];

      if (!ink) {
        continue;
      }

      const frame = frames.get(inkIndex);

      ownDom.push(ink.t - move.t);

      if (frame !== undefined) {
        ownFrame.push(frame - move.t);
      }
    }

    const lastMove = moves.at(-1);

    if (!lastMove) {
      throw new Error(`Stroke ${index + 1} has no last move`);
    }

    const start = { x: down.dx, y: down.dy };
    const end = { x: lastMove.dx, y: lastMove.dy };

    const limit =
      index + 1 < first.downs.length ? (first.downs[index + 1]?.t ?? up.t + 1000) : up.t + 1000;

    const during = cursors.filter((event) => event.t >= down.t && event.t <= limit);

    for (const move of moves) {
      const wanted = project({ x: move.dx, y: move.dy }, start, end);

      const found = during.find((event) => {
        const at = project(event, start, end);

        return at.off <= 2 && at.along >= wanted.along - 0.0005;
      });

      if (found) {
        peerAtMove.push(found.t - move.t);
      }
    }

    const trail = trails.find((event) => event.t >= down.t && event.points >= 2);

    if (trail) {
      lineShown.push(trail.t - down.t);
    }

    const saved = second.marks.find((event) => event.id === id);

    if (saved) {
      strokeSaved.push(saved.t - up.t);
    }

    const firstMove = moves[0];

    if (!firstMove) {
      throw new Error(`Stroke ${index + 1} has no first move`);
    }

    const moving = cursors.filter((event) => event.t >= firstMove.t && event.t <= lastMove.t);

    if (moving.length >= 2) {
      const span = (moving.at(-1)?.t ?? firstMove.t) - (moving[0]?.t ?? firstMove.t);

      if (span > 0) {
        frameRates.push(((moving.length - 1) * 1000) / span);
      }

      let longest = 0;

      for (let at = 1; at < moving.length; at += 1) {
        longest = Math.max(longest, (moving[at]?.t ?? 0) - (moving[at - 1]?.t ?? 0));
      }

      longestGaps.push(longest);
    }
  }

  return [
    { name: "own ink in DOM (ms)", values: ownDom },
    { name: "own ink next frame (ms)", values: ownFrame },
    { name: "peer cursor at move (ms)", values: peerAtMove },
    { name: "pen down to unfinished line (ms)", values: lineShown },
    { name: "pen up to saved stroke (ms)", values: strokeSaved },
    { name: "peer cursor frames/s", values: frameRates, higherIsBetter: true },
    { name: "peer cursor longest gap (ms)", values: longestGaps },
  ];
}

function printTable(rows: ReadonlyArray<Row>): void {
  const width = 38;

  process.stdout.write(
    `${"metric".padEnd(width)}${"median".padStart(10)}${"p95".padStart(10)}${"worst".padStart(10)}\n`,
  );

  for (const row of rows) {
    if (row.values.length === 0) {
      throw new Error(`No samples for ${row.name}`);
    }

    const summary = summarize(row.values, row.higherIsBetter ?? false);

    process.stdout.write(
      `${row.name.padEnd(width)}${cell(summary.median)}${cell(summary.p95)}${cell(summary.worst)}\n`,
    );
  }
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

  const browser = await launchBrowser("chromium");
  const created: Array<string> = [];
  let first: Page | undefined;
  let second: Page | undefined;
  let down = false;
  let beforeDown: ReadonlyArray<string> = [];
  let rows: Array<Row> | undefined;
  let failed: unknown;

  let cleanup: {
    readonly ok: boolean;
    readonly failed: ReadonlyArray<string>;
    readonly why?: string;
  } = {
    ok: true,
    failed: [],
  };

  try {
    const contextOne = await browser.newContext({ ignoreHTTPSErrors: isLocal, viewport });
    const contextTwo = await browser.newContext({ ignoreHTTPSErrors: isLocal, viewport });

    await contextOne.addInitScript(() => {
      const Native = window.WebSocket;

      window.WebSocket = class extends Native {
        constructor(address: string | URL, protocols?: string | Array<string>) {
          if (protocols === undefined) {
            super(address);
          } else {
            super(address, protocols);
          }

          this.addEventListener("message", (event) => {
            const joined = /"joined"\s*:\s*"([^"]+)"/u.exec(String(event.data))?.[1];

            if (joined !== undefined) {
              window.__speedTab = joined;
            }
          });
        }
      };
    });

    for (const context of [contextOne, contextTwo]) {
      await context.addCookies([
        { name: cookieName, value: accessToken, url: origin, httpOnly: true, secure: true },
      ]);
    }

    first = await contextOne.newPage();
    second = await contextTwo.newPage();
    first.setDefaultTimeout(30_000);
    second.setDefaultTimeout(30_000);

    for (const page of [first, second]) {
      const answer = await page.goto(url.href);

      if (answer?.status() !== 200) {
        throw new Error(`The page answered ${answer?.status()}`);
      }
    }

    await Promise.all([waitReady(first), waitReady(second)]);
    await first.waitForFunction(() => window.__speedTab !== undefined);
    const tab = await first.evaluate(() => window.__speedTab ?? "");

    if (tab === "") {
      throw new Error("The page gave no cursor name");
    }

    await instrumentPage1(first);
    await instrumentPage2(second);

    for (let index = 0; index < strokeCount; index += 1) {
      const y = firstY + index * rowGap;
      const start = { x: startX, y };
      const end = { x: endX, y };
      const drawingStart = await screenToDrawing(first, start);

      await first.mouse.move(start.x, start.y);
      await waitPeerAt(second, tab, drawingStart);
      await waitTrailClear(second, tab);
      beforeDown = await markIds(first);
      await first.mouse.down();
      down = true;

      const began = performance.now();

      for (let move = 1; move <= movesPerStroke; move += 1) {
        const wanted = began + (strokeMs * move) / movesPerStroke;
        const wait = wanted - performance.now();

        if (wait > 1) {
          await sleep(wait);
        }

        const at = move / movesPerStroke;

        await first.mouse.move(start.x + (end.x - start.x) * at, start.y + (end.y - start.y) * at);
      }

      await first.mouse.up();
      down = false;
      const id = await waitNewMark(first, beforeDown);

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
      await waitTrailClear(second, tab);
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

    const firstState = await first.evaluate(() => {
      const state = window.__speed1;

      if (!state) {
        throw new Error("The first page has no measurements");
      }

      return state;
    });

    const secondState = await second.evaluate(() => {
      const state = window.__speed2;

      if (!state) {
        throw new Error("The second page has no measurements");
      }

      return state;
    });

    rows = collect(firstState, secondState, tab, created);
  } catch (error) {
    failed = error;

    if (down && first !== undefined && !first.isClosed()) {
      try {
        await first.mouse.up();
        const id = await waitNewMark(first, beforeDown);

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
  const { values } = parseArgs({
    allowPositionals: false,
    options: {
      from: { type: "string" },
    },
  });

  if (values.from === undefined) {
    throw new CouldNotRun(usage);
  }

  return measure(values.from);
});
