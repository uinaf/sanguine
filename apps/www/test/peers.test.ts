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
      peers: () => peers, showPresence() {}, close() {} };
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
  trail: [
    { x: 1, y: 2 },
    { x: 3, y: 4 },
  ],
};

const ben: Peer = { tab: "b", writer: "Ben", at: { x: 5, y: 6 }, color: "white", trail: [] };

const annDrawn = {
  ...{ tab: "a", at: "translate(3 4)", fill: "#ff5265", name: "Ann" },
  ...{ trail: "1,2 3,4", stroke: "#ff5265" },
};

const benDrawn = {
  ...{ tab: "b", at: "translate(5 6)", fill: "#f8f8f8", name: "Ben" },
  ...{ trail: "", stroke: "#f8f8f8" },
};

const crowd = (step: number) =>
  Array.from({ length: 15 }, (_, index): Peer => ({
    tab: String(index),
    writer: `Tester ${index}`,
    at: { x: step + 127, y: index },
    color: index % 2 === 0 ? "red" : "white",
    trail: Array.from({ length: 128 }, (__, point) => ({ x: step + point, y: index })),
  }));

test("a round of 15 drawing peers writes only the two values that each of them changed", async () => {
  const page = await openPeers();

  const counts = await page.evaluate(
    async ([first, second]) => {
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

      await new Promise(requestAnimationFrame);

      return { same, equal, round: window.writes().length };
    },
    [crowd(0), crowd(1)] as const,
  );

  expect(counts).toEqual({ same: 0, equal: 0, round: 30 });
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
  expect(await deliver(page, [white, ben])).toEqual(["polyline stroke", "g fill"]);

  const renamed = { ...white, writer: "Anna" };
  expect(await deliver(page, [renamed, ben])).toEqual(["text childList"]);

  expect(await deliver(page, [{ ...renamed, trail: [] }, ben])).toEqual(["polyline points"]);

  const last = {
    at: "translate(7 8)",
    fill: "#f8f8f8",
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

const frame = async (page: Page, now: number) =>
  page.evaluate((at) => {
    window.speedNow = at;
    window.speedFrames.shift()?.(at);
    const cursor = document.querySelector('#peers g[data-peer="a"]');
    const trail = cursor?.previousElementSibling;

    return {
      cursor: cursor?.getAttribute("transform") ?? "",
      trail: (trail?.getAttribute("points") ?? "").split(" ").filter(Boolean),
      frames: window.speedFrames.length,
    };
  }, now);

test("a cursor moves between two samples", async () => {
  const page = await openPeers();
  await controlled(page);
  await page.evaluate(() => {
    window.deliver([{ tab: "a", writer: "Ann", at: { x: 1, y: 2 }, color: "red", trail: [] }]);
    window.deliver([{ tab: "a", writer: "Ann", at: { x: 9, y: 2 }, color: "red", trail: [] }]);
  });

  expect(await frame(page, 100 + 33 / 4)).toEqual({
    cursor: "translate(3 2)",
    trail: [],
    frames: 1,
  });
  expect(await frame(page, 100 + 33 / 2)).toEqual({
    cursor: "translate(5 2)",
    trail: [],
    frames: 1,
  });
  expect(await frame(page, 100 + (33 * 3) / 4)).toEqual({
    cursor: "translate(7 2)",
    trail: [],
    frames: 1,
  });
  expect(await frame(page, 133)).toEqual({
    cursor: "translate(9 2)",
    trail: [],
    frames: 0,
  });
});

test("an unfinished line never runs ahead of its cursor", async () => {
  const page = await openPeers();
  await controlled(page);
  await page.evaluate(() => {
    window.deliver([
      { tab: "a", writer: "Ann", at: { x: 1, y: 2 }, color: "red", trail: [{ x: 1, y: 2 }] },
    ]);
    window.deliver([
      {
        tab: "a",
        writer: "Ann",
        at: { x: 9, y: 2 },
        color: "red",
        trail: [
          { x: 1, y: 2 },
          { x: 5, y: 2 },
          { x: 9, y: 2 },
        ],
      },
    ]);
  });

  expect(await frame(page, 100 + 33 / 4)).toEqual({
    cursor: "translate(3 2)",
    trail: ["1,2", "3,2"],
    frames: 1,
  });
  expect(await frame(page, 100 + 33 / 2)).toEqual({
    cursor: "translate(5 2)",
    trail: ["1,2", "5,2"],
    frames: 1,
  });
  expect(await frame(page, 100 + (33 * 3) / 4)).toEqual({
    cursor: "translate(7 2)",
    trail: ["1,2", "5,2", "7,2"],
    frames: 1,
  });
  expect(await frame(page, 133)).toEqual({
    cursor: "translate(9 2)",
    trail: ["1,2", "5,2", "9,2"],
    frames: 0,
  });
});

test("a long stroke that loses its oldest points still moves between two samples", async () => {
  const page = await openPeers();
  await controlled(page);
  await page.evaluate(() => {
    for (const first of [0, 8]) {
      const trail = Array.from({ length: 11 }, (_, at) => ({ x: first + at * 4, y: 2 }));

      window.deliver([
        { tab: "a", writer: "Ann", at: { x: first + 40, y: 2 }, color: "red", trail },
      ]);
    }
  });

  const shown = [];

  for (const part of [1 / 4, 1 / 2, 3 / 4, 1.01]) {
    const { cursor, trail } = await frame(page, 100 + 33 * part);

    shown.push([cursor, trail[0], trail.at(-1)]);
  }

  expect(shown).toEqual([42, 44, 46, 48].map((x) => [`translate(${x} 2)`, "8,2", `${x},2`]));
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

  expect(await order()).toEqual(["paper", "peers", "invitation"]);

  expect(await page.evaluate(() => document.elementFromPoint(503, 308)?.id)).toBe("paper");
  await page.evaluate(() => window.board.tool("pen"));
  await page.mouse.move(503, 308);
  await page.mouse.down();
  await page.mouse.move(540, 330, { steps: 3 });
  await page.mouse.up();
  expect(await page.evaluate(() => window.saved.length)).toBe(1);

  await page.evaluate(() => window.dispatchEvent(new PageTransitionEvent("pagehide")));
  expect(await order()).toEqual(["paper", "invitation"]);
});
