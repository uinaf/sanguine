import type { Page } from "playwright";
import { parse, string } from "valibot";

import { CouldNotRun } from "../../../tools/exit.ts";
import type { Point, Recorded, SpeedState } from "./shared.ts";
import { sleep } from "./shared.ts";

export async function instrument(page: Page, tab: string): Promise<void> {
  await page.evaluate((tab) => {
    const paper = document.querySelector<SVGSVGElement>("#paper");
    const layer = document.querySelector("#peers");

    if (!paper || !layer) {
      throw new Error("Missing the drawing");
    }

    const origin = performance.timeOrigin;
    const now = () => origin + performance.now();

    const state: SpeedState = {
      downs: [],
      ups: [],
      moves: [],
      ink: [],
      frames: [],
      cursors: [],
      trails: [],
      marks: [],
    };

    window.__speed = state;

    const elementNode = Node.ELEMENT_NODE;
    const isElement = (node: Node): node is Element => node.nodeType === elementNode;
    const inside = (event: PointerEvent) => event.composedPath().includes(paper);

    const pointOf = (x: number, y: number) => {
      const matrix = paper.getScreenCTM();
      const at = matrix ? new DOMPoint(x, y).matrixTransform(matrix.inverse()) : undefined;

      return at ? { x: at.x, y: at.y } : { x: 0, y: 0 };
    };

    const record = (event: PointerEvent, list?: Array<Recorded>) => {
      if (event.pointerType !== "mouse" || !inside(event)) {
        return;
      }

      if (list) {
        list.push({ t: now(), ...pointOf(event.clientX, event.clientY) });
      } else {
        state.ups.push(now());
      }
    };

    window.addEventListener("pointerdown", (event) => record(event, state.downs), true);
    window.addEventListener("pointerup", (event) => record(event), true);
    window.addEventListener("pointermove", (event) => record(event, state.moves), true);

    new MutationObserver((records) => {
      for (const record of records) {
        const target = record.target;

        if (
          !isElement(target) ||
          target.localName !== "path" ||
          target.hasAttribute("data-ink") ||
          target.closest("[data-mark], #origin, #example") !== null
        ) {
          return;
        }

        const match = /L([^ ]+) ([^ ]+)$/u.exec(target.getAttribute("d") ?? "");
        const x = Number(match?.[1]);
        const y = Number(match?.[2]);

        if (!Number.isFinite(x) || !Number.isFinite(y)) {
          return;
        }

        state.ink.push({ t: now(), x, y });
      }
    }).observe(paper, { subtree: true, attributes: true, attributeFilter: ["d"] });

    new MutationObserver((records) => {
      for (const record of records) {
        const target = record.target;

        if (!isElement(target)) {
          return;
        }

        const owner = target.nextElementSibling?.getAttribute("data-peer");

        if (!owner) {
          return;
        }

        const points = (target.getAttribute("points") ?? "")
          .trim()
          .split(/\s+/u)
          .filter(Boolean).length;

        state.trails.push({ t: now(), tab: owner, points });
      }
    }).observe(layer, { subtree: true, attributes: true, attributeFilter: ["points"] });

    new MutationObserver((records) => {
      for (const record of records) {
        for (const node of record.addedNodes) {
          if (!isElement(node)) {
            continue;
          }

          const found = node.matches("[data-mark]")
            ? [node]
            : Array.from(node.querySelectorAll("[data-mark]"));

          const ids = found
            .map((mark) => mark.getAttribute("data-mark"))
            .filter((id) => id !== null);

          for (const id of ids) {
            state.marks.push({ t: now(), id });
          }
        }
      }
    }).observe(paper, { subtree: true, childList: true });

    let lastCursor: string | undefined;
    let framed = 0;
    const translatePattern = /translate\(\s*([-+0-9.eE]+)[ ,]+([-+0-9.eE]+)\s*\)/u;

    const sampleCursor = (time: number) => {
      requestAnimationFrame(sampleCursor);
      const stamp = origin + time;

      while (framed < state.ink.length && (state.ink[framed]?.t ?? stamp) < stamp) {
        state.frames.push({ ink: framed, t: stamp });
        framed += 1;
      }

      setTimeout(() => {
        const cursor = document.querySelector(`#peers g[data-peer="${CSS.escape(tab)}"]`);
        const match = translatePattern.exec(cursor?.getAttribute("transform") ?? "");

        if (!cursor || !match) {
          lastCursor = undefined;

          return;
        }

        const at = { x: Number(match[1]), y: Number(match[2]) };
        const key = `${at.x} ${at.y}`;

        if (key !== lastCursor) {
          lastCursor = key;
          state.cursors.push({ t: stamp, tab, ...at });
        }
      }, 0);
    };

    requestAnimationFrame(sampleCursor);
  }, tab);
}

async function lastShown(page: Page, tab: string): Promise<string> {
  return page
    .evaluate(
      (tab) =>
        document
          .querySelector(`#peers g[data-peer="${CSS.escape(tab)}"]`)
          ?.getAttribute("transform") ?? "no cursor",
      tab,
    )
    .catch(() => "unreadable");
}

async function waitOn<T>(
  page: Page,
  tab: string,
  stroke: number,
  why: string,
  run: () => Promise<T>,
): Promise<void> {
  try {
    await run();
  } catch (cause) {
    const shown = await lastShown(page, tab);
    throw new Error(`Stroke ${stroke}: ${why}; its last cursor was ${shown}`, { cause });
  }
}

export async function waitPeerAt(
  page: Page,
  tab: string,
  at: Point,
  stroke: number,
): Promise<void> {
  await waitOn(
    page,
    tab,
    stroke,
    `page 2 did not show the peer cursor at (${at.x.toFixed(1)}, ${at.y.toFixed(1)}) and its presence connection was welcomed`,
    () =>
      page.waitForFunction(
        ({ tab, x, y }) => {
          const cursor = document.querySelector(`#peers g[data-peer="${CSS.escape(tab)}"]`);

          const match = /translate\(\s*([-+0-9.eE]+)[ ,]+([-+0-9.eE]+)\s*\)/u.exec(
            cursor?.getAttribute("transform") ?? "",
          );

          if (!match) {
            return false;
          }

          return Math.hypot(Number(match[1]) - x, Number(match[2]) - y) <= 1;
        },
        { tab, ...at },
        { timeout: 10_000, polling: "raf" },
      ),
  );

  await sleep(80);
}

export async function waitTrailClear(page: Page, tab: string, stroke: number): Promise<void> {
  await waitOn(page, tab, stroke, "page 2 kept its unfinished line", () =>
    page.waitForFunction(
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
    ),
  );
}

/** The name that this run draws under, as the other page shows it. */
export async function writerOf(page: Page, tab: string): Promise<string> {
  const name = await page.locator(`[data-peer="${tab}"]`).getAttribute("data-writer");

  if (name === null || name === "") {
    throw new Error("The other page shows no name at the cursor");
  }

  return name;
}

const fewestFrames = 55;

/** A browser that draws an empty page slowly would make every site look slow. */
export async function requireFrames(page: Page): Promise<void> {
  const frames = await page.evaluate(
    () =>
      new Promise<number>((resolve) => {
        let count = -1;
        let start: number | undefined;

        const next = (now: number) => {
          start ??= now;
          count += 1;

          if (now - start >= 1000) {
            resolve((count * 1000) / (now - start));
          } else {
            requestAnimationFrame(next);
          }
        };

        requestAnimationFrame(next);
      }),
  );

  await page.close();

  if (frames < fewestFrames) {
    throw new CouldNotRun(
      `This browser draws an empty page only ${Math.round(frames)} times per second, so it cannot measure a site`,
    );
  }
}

/** Somebody else can draw at the same moment, and that stroke is not ours to erase. */
export async function waitNewMark(
  page: Page,
  writer: string,
  before: ReadonlyArray<string>,
): Promise<string> {
  const handle = await page.waitForFunction(
    ({ writer, before }) =>
      Array.from(
        document.querySelectorAll(`#paper [data-mark][data-writer="${CSS.escape(writer)}"]`),
        (node) => node.getAttribute("data-mark") ?? "",
      ).find((id) => id !== "" && !before.includes(id)) ?? null,
    { writer, before },
    { timeout: 15_000 },
  );

  return parse(string(), await handle.jsonValue());
}
