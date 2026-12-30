import { readFile } from "node:fs/promises";
import { stripTypeScriptTypes } from "node:module";
import type { Peer } from "@sanguine.build/client/drawing";
import type { surface } from "@sanguine.build/client/editor";
import type { Page } from "playwright";
import { expect, onTestFinished, test } from "vite-plus/test";

import { launchBrowser } from "../../../tools/launch.ts";
import { seats } from "../worker/limits.ts";

declare global {
  interface Window {
    board: ReturnType<typeof surface>;
    deliver: (peers: ReadonlyArray<Peer>) => void;
    /** Every write to the peers since the last call, also one that changed nothing. */
    writes: () => Array<string>;
  }
}

const site = "https://sanguine.build";

const html = `<style>body { margin: 0 } #paper { display: block; width: 1000px; height: 600px }</style>
  <svg id="paper"></svg><p class="invitation"></p><p id="save"></p>
  <div id="studio"></div><div id="controls"></div><button id="share"></button>
  <div id="recovery"><p id="pending"></p><p id="reason"></p><button id="send"></button><button id="drop"></button></div>
  <script type="importmap">{"imports":{
    "valibot": "/valibot",
    "@sanguine.build/client/browser": "/room.js",
    "@sanguine.build/client/editor": "/client/editor.ts"
  }}</script>`;

const room = `
  let peers = [];
  const state = { why: null, isSaved: true, waiting: false, keeping: false, canEdit: true };
  export async function openDrawing({ onChange }) {
    window.deliver = (next) => { peers = next; onChange(); };
    const marks = [];
    return { loaded: Promise.resolve(), state: () => state, marks: () => marks, unsaved: () => [],
      peers: () => peers, showPresence() {}, close() {} };
  }`;

async function openPeers() {
  const browser = await launchBrowser();
  onTestFinished(() => browser.close());
  const page = await browser.newPage({ viewport: { width: 1000, height: 600 } });

  await page.route(`${site}/**`, async (route) => {
    const path = new URL(route.request().url()).pathname;

    if (path === "/") {
      await route.fulfill({ contentType: "text/html", body: html });

      return;
    }

    const contentType = "text/javascript";

    if (path === "/worker/limits.ts") {
      await route.fulfill({ contentType, body: `export const seats = ${JSON.stringify(seats)};` });

      return;
    }

    if (path === "/room.js") {
      await route.fulfill({ contentType, body: room });

      return;
    }

    if (path === "/valibot") {
      await route.fulfill({
        contentType,
        path: new URL(import.meta.resolve("valibot")).pathname,
      });

      return;
    }

    const file = path.startsWith("/client/")
      ? new URL(
          `.${path.slice("/client".length)}`,
          import.meta.resolve("@sanguine.build/client/editor"),
        )
      : new URL(`../src${path}`, import.meta.url);

    await route.fulfill({
      contentType,
      body: stripTypeScriptTypes(await readFile(file, "utf8")),
    });
  });
  await page.goto(site);
  await page.addScriptTag({
    type: "module",
    content: `
      import { surface } from "@sanguine.build/client/editor";
      import { join } from "/drawing/shared.ts";
      const paper = document.querySelector("#paper");
      await join((callbacks) => (window.board = surface(paper, { ...callbacks, select() {}, zoom() {} })));
      let records = [];
      const seen = new MutationObserver((next) => records.push(...next));
      const all = { subtree: true, attributes: true, childList: true, characterData: true };
      seen.observe(paper.lastElementChild, all);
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
  page.evaluate((next) => {
    window.writes();
    window.deliver(next);

    return window.writes();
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

      return { same, equal, round: window.writes().length };
    },
    [crowd(0), crowd(1)] as const,
  );

  expect(counts).toEqual({ same: 0, equal: 0, round: 30 });
});

test("each change of a peer is drawn, and nothing beside it is written", async () => {
  const page = await openPeers();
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

  expect(await deliver(page, [ben])).toEqual(["g childList", "g childList"]);
  expect(await drawn(page)).toEqual([benDrawn]);
  expect(await page.locator("#paper polyline").count()).toBe(1);

  await deliver(page, [ann, ben]);
  expect(await drawn(page)).toEqual([benDrawn, annDrawn]);
  await deliver(page, []);
  expect(await drawn(page)).toEqual([]);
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

test("a label keeps its size on the screen after a zoom, and moving the view does not write it", async () => {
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
    writes: ["g transform", "g transform"],
    viewBox: "-250 -150 500 300",
    labels,
  });
  expect(await act("pan")).toEqual({ writes: [], viewBox: "10 20 500 300", labels });

  await deliver(page, [ann, ben, { ...ben, tab: "c" }]);
  expect(await page.locator("[data-peer='c'] > g").getAttribute("transform")).toBe("scale(0.5)");
});
