import type { Peer } from "@sanguine.build/client/drawing";
import type { Page } from "playwright";
import { expect, test } from "vite-plus/test";

import { openSharedPage } from "./shared-page.ts";

declare global {
  interface Window {
    deliver: (peers: ReadonlyArray<Peer>) => void;
    /** Every write to the peers since the last call, also one that changed nothing. */
    writes: () => Array<string>;
    saved: Array<string>;
    /** For each frame after it was drawn: where the drawing and the peers stand. */
    places: Array<{ paper: string; peers: string }>;
    speedNow: number;
    speedFrames: Array<FrameRequestCallback>;
  }
}

const room = `
  let peers = [];
  const state = { why: null, isSaved: true, waiting: false, keeping: false, canEdit: true };
  export async function openDrawing({ onChange }) {
    window.deliver = (next) => { peers = next; onChange(); };
    const marks = [];
    const drags = new Map();
    return { loaded: Promise.resolve(), state: () => state, marks: () => marks, unsaved: () => [],
      save: async (_, ink) => { (window.saved ??= []).push(ink); },
      drags: () => drags, showDrag() {},
      peers: () => peers, here: () => [], showPresence() {}, close() {} };
  }`;

async function openPeers() {
  const page = await openSharedPage(room);
  await page.addScriptTag({
    type: "module",
    content: `
      let records = [];
      const seen = new MutationObserver((next) => records.push(...next));
      const all = { subtree: true, attributes: true, childList: true, characterData: true };
      seen.observe(document.querySelector("#peers"), all);
      window.writes = () => {
        const all = [...records, ...seen.takeRecords()];
        records = [];
        return all.map(({ target, type, attributeName }) => target.nodeName + " " + (attributeName ?? type));
      };
    `,
  });
  await page.waitForFunction(() => "writes" in window);

  return page;
}

const deliver = (page: Page, peers: ReadonlyArray<Peer>) =>
  page.evaluate(async (next) => {
    window.writes();
    window.deliver(next);
    const all: Array<string> = [];

    for (let frame = 0; frame < 20; frame += 1) {
      await new Promise(requestAnimationFrame);
      const changed = window.writes();

      if (frame > 0 && changed.length === 0) {
        return all;
      }

      all.push(...changed);
    }

    return all;
  }, peers);

const drawn = (page: Page) =>
  page.locator("[data-peer]").evaluateAll((cursors) =>
    cursors.map((cursor) => ({
      tab: cursor.getAttribute("data-peer"),
      at: cursor.getAttribute("transform"),
      fill: cursor.getAttribute("fill"),
      name: cursor.querySelector("text")?.textContent,
      trail: cursor.previousElementSibling?.getAttribute("points"),
      stroke: cursor.previousElementSibling?.getAttribute("stroke"),
    })),
  );

const ann: Peer = {
  tab: "a",
  writer: "Ann",
  at: { x: 3, y: 4 },
  color: "red",
  isPaused: false,
  trail: [
    { x: 1, y: 2 },
    { x: 3, y: 4 },
  ],
};

const ben: Peer = {
  tab: "b",
  writer: "Ben",
  at: { x: 5, y: 6 },
  color: "white",
  isPaused: false,
  trail: [],
};

const annDrawn = {
  ...{ tab: "a", at: "translate(3 4)", fill: "#92c8ff", name: "Ann" },
  ...{ trail: "1,2 3,4", stroke: "#ff5265" },
};

const benDrawn = {
  ...{ tab: "b", at: "translate(5 6)", fill: "#92c8ff", name: "Ben" },
  ...{ trail: "", stroke: "#f8f8f8" },
};

const crowd = (step: number) =>
  Array.from({ length: 15 }, (_, index): Peer => ({
    tab: String(index),
    writer: `Tester ${index}`,
    at: { x: step + 127, y: index },
    isPaused: false,
    color: index % 2 === 0 ? "red" : "white",
    trail: Array.from({ length: 128 }, (__, point) => ({ x: step + point, y: index })),
  }));

test("a round of 15 drawing peers writes only the two values that each of them changed", async () => {
  const page = await openPeers();

  const now = Date.now();

  await page.clock.install({ time: new Date(now - 10_000) });
  await page.clock.pauseAt(new Date(now));

  const quiet = await page.evaluate(
    ([first, second]) => {
      const peers = [...first];
      window.deliver([...peers]);
      window.writes();
      window.deliver([...peers]);
      const same = window.writes().length;
      window.deliver(structuredClone(peers));
      const equal = window.writes().length;

      for (const [index, peer] of second.entries()) {
        peers[index] = peer;
        window.deliver([...peers]);
      }

      return { same, equal };
    },
    [crowd(0), crowd(1)] as const,
  );

  expect(quiet).toEqual({ same: 0, equal: 0 });
  await page.clock.runFor(16);
  expect(await page.evaluate(() => window.writes().length)).toBe(30);
});

test("each change of a peer is drawn, and nothing beside it is written", async () => {
  const page = await openPeers();
  await page.emulateMedia({ reducedMotion: "reduce" });
  await deliver(page, [ann, ben]);
  expect(await drawn(page)).toEqual([annDrawn, benDrawn]);

  const moved = { ...ann, at: { x: 7, y: 8 } };
  expect(await deliver(page, [moved, ben])).toEqual(["g transform"]);
  expect(await drawn(page)).toEqual([{ ...annDrawn, at: "translate(7 8)" }, benDrawn]);

  const white: Peer = { ...moved, color: "white" };
  expect(await deliver(page, [white, ben])).toEqual(["polyline stroke"]);

  const renamed = { ...white, writer: "Anna" };
  expect(await deliver(page, [renamed, ben])).toEqual([
    "g data-writer",
    "text childList",
    "rect width",
  ]);

  expect(await deliver(page, [{ ...renamed, trail: [] }, ben])).toEqual(["polyline points"]);

  const last = {
    at: "translate(7 8)",
    fill: "#92c8ff",
    stroke: "#f8f8f8",
    name: "Anna",
    trail: "",
  };

  expect(await drawn(page)).toEqual([{ ...annDrawn, ...last }, benDrawn]);

  expect(await deliver(page, [ben])).toEqual(["svg childList", "svg childList"]);
  expect(await drawn(page)).toEqual([benDrawn]);
  expect(await page.locator("#peers polyline").count()).toBe(1);

  await deliver(page, [ann, ben]);
  expect(await drawn(page)).toEqual([benDrawn, annDrawn]);
  await deliver(page, []);
  expect(await drawn(page)).toEqual([]);
});

async function controlled(page: Page) {
  await page.evaluate(() => {
    window.speedNow = 100;
    window.speedFrames = [];
    Object.defineProperty(performance, "now", {
      configurable: true,
      value: () => window.speedNow,
    });
    window.requestAnimationFrame = (callback) => {
      window.speedFrames.push(callback);

      return window.speedFrames.length;
    };

    window.cancelAnimationFrame = () => {};
  });
}

const follow = (page: Page, places: ReadonlyArray<Peer["at"]>, draws = false) =>
  page.evaluate(
    ({ places, draws }) => {
      const shown: Array<{ now: number; x: number; y: number; line: Array<string> }> = [];
      const first = window.speedNow;
      let next = 0;

      for (let now = first; now <= first + places.length * 25 + 300; now += 25 / 3) {
        window.speedNow = now;

        for (; next < places.length && first + next * 25 <= now + 0.01; next += 1) {
          const at = places[next] ?? { x: 0, y: 0 };
          const trail = draws ? places.slice(Math.max(0, next - 9), next + 1) : [];

          window.deliver([{ tab: "a", writer: "Ann", at, color: "red", isPaused: false, trail }]);
        }

        window.speedFrames.splice(0).forEach((act) => act(now));

        const cursor = document.querySelector('#peers g[data-peer="a"]');

        const place =
          cursor
            ?.getAttribute("transform")
            ?.match(/-?[\d.]+/gu)
            ?.map(Number) ?? [];

        const line = cursor?.previousElementSibling?.getAttribute("points") ?? "";

        shown.push({
          ...{ now: now - first, x: place[0] ?? Number.NaN, y: place[1] ?? Number.NaN },
          line: line.split(" ").filter(Boolean),
        });
      }

      return { shown, waiting: window.speedFrames.length };
    },
    { places, draws },
  );

const even = Array.from({ length: 20 }, (_, index) => ({ x: index * 10, y: 0 }));

test("a cursor in even motion is where the person is now, in every frame, and rests where they stop", async () => {
  const page = await openPeers();

  await controlled(page);

  const { shown, waiting } = await follow(page, even);
  const moving = shown.filter(({ now }) => now > 150 && now < 475);

  expect(moving.length).toBeGreaterThan(30);

  for (const { now, x } of moving) {
    expect(Math.abs(x - (now / 25) * 10), `at ${now} ms`).toBeLessThan(1);
  }

  expect(Math.max(...shown.map(({ x }) => x)), "a stop shows no far place").toBeLessThan(190 + 14);

  for (const [index, { now, x }] of shown.entries()) {
    const before = shown[index - 1]?.x ?? x;

    expect(before - x, `it goes back softly at ${now} ms`).toBeLessThan(1.5);
  }

  expect(shown.at(-1)).toMatchObject({ x: 190, y: 0 });
  expect(waiting, "a still cursor asks for no frame").toBe(0);
});

const right = [0, 20, 40, 60, 80].map((x) => ({ x, y: 0 }));

test.each([
  ["slows down", [...right, { x: 81, y: 0 }], false],
  ["turns while it draws", [...right, { x: 80, y: 20 }], true],
])("a hand that %s and stops moves its cursor without a jump", async (_, places, draws) => {
  const page = await openPeers();

  await controlled(page);

  const { shown } = await follow(page, places, draws);
  const stopped = shown.filter(({ now }) => now > places.length * 25 + 20);

  for (const [index, { now, x, y }] of stopped.entries()) {
    const before = stopped[index - 1] ?? { x, y };

    expect(Math.hypot(x - before.x, y - before.y), `at ${now} ms`).toBeLessThan(1.5);
  }

  expect(stopped.at(-1)).toMatchObject(places.at(-1) ?? {});
});

test("a late sample does not send a cursor back", async () => {
  const page = await openPeers();

  await controlled(page);

  const late = await page.evaluate(async () => {
    const seen: Array<number> = [];

    for (const [now, x] of [
      [100, 0],
      [125, 10],
      [150, 20],
      [175, 30],
      [225, 50],
      [250, 60],
    ] as const) {
      while (window.speedNow < now) {
        window.speedNow += 5;
        window.speedFrames.splice(0).forEach((act) => act(window.speedNow));
        const cursor = document.querySelector('#peers g[data-peer="a"]');
        seen.push(Number(/-?[\d.]+/u.exec(cursor?.getAttribute("transform") ?? "")?.[0]));
      }

      window.deliver([
        { tab: "a", writer: "Ann", at: { x, y: 0 }, color: "red", isPaused: false, trail: [] },
      ]);
    }

    return seen;
  });

  expect(late).toEqual(late.toSorted((one, other) => one - other));
});

test("a cursor turns a corner without a jump and never shows further off than it may", async () => {
  const page = await openPeers();

  await controlled(page);

  const corner = [
    ...Array.from({ length: 10 }, (_, index) => ({ x: index * 40, y: 0 })),
    ...Array.from({ length: 10 }, (_, index) => ({ x: 360, y: (index + 1) * 40 })),
  ];

  const { shown } = await follow(page, corner);

  for (const [index, { x, y }] of shown.entries()) {
    const before = shown[index - 1] ?? { x, y };

    expect(Math.hypot(x - before.x, y - before.y)).toBeLessThan(40);
    expect(x).toBeLessThanOrEqual(360 + 16);
  }

  expect(shown.at(-1)).toMatchObject({ x: 360, y: 400 });
});

test("an unfinished line ends at its cursor in every frame, also when it loses its oldest points", async () => {
  const page = await openPeers();

  await controlled(page);

  const { shown } = await follow(page, even, true);

  for (const { x, y, line } of shown.slice(1)) {
    expect(line.at(-1)).toBe(`${x},${y}`);
  }

  expect(shown.at(-1)?.line).toEqual(even.slice(-10).map(({ x, y }) => `${x},${y}`));
});

test("reduced motion jumps to the newest cursor at once", async () => {
  const page = await openPeers();
  await page.emulateMedia({ reducedMotion: "reduce" });
  await deliver(page, [ann]);

  const moved = await page.evaluate(
    (next) => {
      window.deliver([next]);

      return document.querySelector('#peers g[data-peer="a"]')?.getAttribute("transform");
    },
    { ...ann, at: { x: 7, y: 8 } },
  );

  expect(moved).toBe("translate(7 8)");
});

test("the same peers come back after everybody left", async () => {
  const page = await openPeers();
  await page.evaluate(
    (peers) => {
      window.deliver(peers);
      window.deliver([]);
      window.deliver(peers);
    },
    [ann, ben],
  );
  expect(await drawn(page)).toEqual([annDrawn, benDrawn]);
});

test("a label keeps its size on the screen after a zoom, and moving the view writes only the view", async () => {
  const page = await openPeers();
  await deliver(page, [ann, ben]);

  const act = (kind: "zoom" | "pan") =>
    page.evaluate(async (how) => {
      window.writes();
      const paper = document.querySelector("#paper");

      if (how === "zoom") {
        window.board.zoom(2);
      } else {
        paper?.setAttribute("viewBox", "10 20 500 300");
      }

      await new Promise(requestAnimationFrame);

      return {
        writes: window.writes(),
        viewBox: paper?.getAttribute("viewBox"),
        labels: Array.from(document.querySelectorAll("[data-peer] > g"), (badge) =>
          badge.getAttribute("transform"),
        ),
      };
    }, kind);

  const labels = ["scale(0.5)", "scale(0.5)"];

  expect(await act("zoom")).toEqual({
    writes: ["svg viewBox", "g transform", "g transform"],
    viewBox: "-250 -150 500 300",
    labels,
  });
  expect(await act("pan")).toEqual({
    writes: ["svg viewBox"],
    viewBox: "10 20 500 300",
    labels,
  });

  await deliver(page, [ann, ben, { ...ben, tab: "c" }]);
  expect(await page.locator("[data-peer='c'] > g").getAttribute("transform")).toBe("scale(0.5)");
});

test("the peers stay on their place in the drawing in each frame of a pan, a zoom, a pinch and a resize", async () => {
  const page = await openPeers();
  await deliver(page, [ann, ben]);
  await page.evaluate(() => {
    window.places = [];
    const drawing = document.querySelector<SVGSVGElement>("#paper");
    const peers = document.querySelector<SVGSVGElement>("#peers");
    const { port1, port2 } = new MessageChannel();

    port1.onmessage = () => {
      const [paper, peersNow] = [drawing, peers].map((svg) => {
        const matrix = svg?.getScreenCTM();

        return matrix ? [matrix.a, matrix.d, matrix.e, matrix.f].join(" ") : "nowhere";
      });

      window.places.push({ paper: paper ?? "", peers: peersNow ?? "" });
      requestAnimationFrame(() => port2.postMessage(null));
    };

    port2.postMessage(null);
  });

  const watch = async (act: () => Promise<void>) => {
    await page.evaluate(() => {
      window.places.length = 0;
    });
    await page.waitForFunction(() => window.places.length > 0);
    await act();
    const count = await page.evaluate(() => window.places.length);
    await page.waitForFunction((least) => window.places.length > least + 2, count);
    const places = await page.evaluate(() => window.places);
    expect(new Set(places.map(({ paper }) => paper)).size).toBeGreaterThan(1);
    expect(places.filter(({ paper, peers }) => paper !== peers)).toEqual([]);
  };

  await watch(async () => {
    await page.evaluate(() => window.board.tool("hand"));
    await page.mouse.move(500, 300);
    await page.mouse.down();
    await page.mouse.move(620, 380, { steps: 5 });
    await page.mouse.up();
  });
  await watch(() => page.mouse.wheel(0, -200));
  await watch(() =>
    page.evaluate(async () => {
      const paper = document.querySelector<SVGSVGElement>("#paper");

      if (!paper) {
        throw new Error("Missing the drawing");
      }

      paper.setPointerCapture = () => {};

      const touch = (type: string, pointerId: number, clientX: number, clientY: number) =>
        paper.dispatchEvent(
          new PointerEvent(type, { pointerId, clientX, clientY, pointerType: "touch" }),
        );

      touch("pointerdown", 11, 400, 300);
      touch("pointerdown", 12, 600, 300);

      for (let step = 1; step <= 5; step++) {
        touch("pointermove", 11, 400 - step * 9, 300 + step * 4);
        touch("pointermove", 12, 600 + step * 15, 300 + step * 7);
        await new Promise(requestAnimationFrame);
      }

      touch("pointerup", 11, 355, 320);
      touch("pointerup", 12, 675, 335);
    }),
  );
  await watch(() => page.setViewportSize({ width: 390, height: 844 }));
  await watch(() => page.evaluate(() => window.board.fit()));
});

test("the peers lie over the drawing once, let every press through and leave with the page", async () => {
  const page = await openPeers();

  const touched = await page.evaluate(
    (peers) => {
      const drawing = document.querySelector("#paper");

      if (!drawing) {
        throw new Error("Missing the drawing");
      }

      const seen = new MutationObserver(() => {});
      seen.observe(drawing, { subtree: true, attributes: true, childList: true });
      window.deliver(peers);

      return seen.takeRecords().length;
    },
    [{ ...ann, at: { x: 0, y: 0 } }, ben],
  );

  expect(touched).toBe(0);

  const order = () =>
    page
      .locator("#studio")
      .evaluate((studio) => Array.from(studio.children, (node) => node.id || node.className));

  expect(await order()).toEqual(["paper", "peers"]);

  expect(await page.evaluate(() => document.elementFromPoint(503, 308)?.id)).toBe("paper");
  await page.evaluate(() => window.board.tool("pen"));
  await page.mouse.move(503, 308);
  await page.mouse.down();
  await page.mouse.move(540, 330, { steps: 3 });
  await page.mouse.up();
  expect(await page.evaluate(() => window.saved.length)).toBe(1);

  await page.evaluate(() => window.dispatchEvent(new PageTransitionEvent("pagehide")));
  expect(await order()).toEqual(["paper"]);
});

const peer = (tab: string, writer: string, x: number, y: number): Peer => ({
  ...{ tab, writer, at: { x, y }, color: "red", isPaused: false, trail: [] },
});

test("every name stays on the screen at each edge, also after the view moved", async () => {
  const page = await openPeers();

  const { right, bottom } = await page.evaluate(() => {
    const view = document.querySelector<SVGSVGElement>("#paper")?.viewBox.baseVal;

    return {
      right: (view?.x ?? 0) + (view?.width ?? 0),
      bottom: (view?.y ?? 0) + (view?.height ?? 0),
    };
  });

  const outside = () =>
    page.locator("[data-peer] rect").evaluateAll(
      (tags) =>
        tags.filter((tag) => {
          const box = tag.getBoundingClientRect();

          return box.right > window.innerWidth || box.bottom > window.innerHeight || box.left < 0;
        }).length,
    );

  await deliver(page, [
    peer("a", "Pip-012345", right - 10, 40),
    peer("b", "Visitor-a263dd9c", right - 30, bottom - 10),
    peer("c", "Visitor-00000000", right / 2, bottom - 10),
  ]);
  expect(await outside()).toBe(0);
  expect(await page.locator("[data-peer] text").allTextContents()).toEqual([
    "Pip · agent",
    "Merry Panda",
    "Calm Otter",
  ]);

  await page.evaluate(() => {
    const paper = document.querySelector<SVGSVGElement>("#paper");
    const { x, y, width, height } = paper?.viewBox.baseVal ?? new DOMRect();

    paper?.setAttribute("viewBox", `${x + 60} ${y + 60} ${width} ${height}`);
  });
  await page.evaluate(() => new Promise(requestAnimationFrame));
  expect(await outside(), "the names turn back where there is room").toBe(0);
  expect(await page.locator('[data-peer="c"] > g > g').getAttribute("transform")).toBe(
    "translate(0 0)",
  );
});
