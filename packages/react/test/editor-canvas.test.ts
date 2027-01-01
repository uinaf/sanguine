import { join } from "node:path";
import { DatabaseSync } from "node:sqlite";

import { defineAgent } from "@sanguine.build/client/agent";
import { Stroke } from "@sanguine.build/client/drawing";
import { writeChanges } from "@sanguine.build/core/define";
import { decodeEntry, type StoredChange } from "@sanguine.build/proto/v1";
import { instance, object, parse } from "valibot";
import { build } from "vite";
import { expect, onTestFinished, test } from "vite-plus/test";

import { browserName } from "../../../tools/browser.ts";
import { launchBrowser } from "../../../tools/launch.ts";
import { countWork } from "../../client/test/work.ts";
import type { AnyAgent } from "../../server/src/agents.ts";
import { open, openTab, readLog, sees } from "../../server/test/harness.ts";
import { Board, Card } from "./canvas-plan.ts";

const files = (async () => {
  const built = await build({
    ...{ root: join(import.meta.dirname, "page"), configFile: false, logLevel: "warn" },
    define: { "process.env.NODE_ENV": '"development"' },
    build: {
      ...{ write: false, minify: false, target: "esnext" },
      rolldownOptions: {
        input: join(import.meta.dirname, "page/canvas.ts"),
        output: { entryFileNames: "main.js" },
      },
    },
  });

  if (!("output" in built)) {
    throw new Error("the page did not build");
  }

  return new Map(
    built.output.map((file) => [
      `/${file.fileName}`,
      file.type === "chunk" ? file.code : Buffer.from(file.source),
    ]),
  );
})();

type VisitOptions = {
  readonly agents?: ReadonlyArray<AnyAgent>;
  readonly viewport?: { readonly width: number; readonly height: number };
  readonly hasTouch?: boolean;
};

async function visit(options: VisitOptions = {}) {
  const built = await files;
  const { agents, viewport = { width: 1000, height: 600 }, hasTouch = false } = options;

  const { server, file, port } = await open({
    canvases: [Board],
    ...(agents === undefined ? null : { agents }),
    page: async () => ({
      middlewares: ({ url = "" }, response) => {
        const isHome = url === "/";
        const type = isHome ? "text/html" : url.endsWith(".wasm") ? "application/wasm" : "";

        const body = isHome
          ? '<!doctype html><body style="margin:0"><script type="module" src="/main.js"></script>'
          : built.get(url);

        response.writeHead(body === undefined ? 404 : 200, {
          "Content-Type": type || "text/javascript",
        });
        response.end(body);
      },
      close: async () => {},
    }),
  });

  const browser = await launchBrowser();

  onTestFinished(() => browser.close());

  const page = await browser.newPage({ viewport, hasTouch });

  await page.goto(server.url);

  return { page, server, file, port };
}

const at = (page: Awaited<ReturnType<typeof visit>>["page"]) =>
  page.locator("[data-item]").evaluate((node) => ({
    id: node.getAttribute("data-item"),
    x: Number.parseFloat(node.style.left),
    y: Number.parseFloat(node.style.top),
  }));

const transforms = (page: Awaited<ReturnType<typeof visit>>["page"]) =>
  page
    .locator("[data-mark]")
    .evaluateAll((nodes) => nodes.map((node) => node.getAttribute("transform")));

const shifted = (ink: string, dx: number): string => {
  const parsed: { readonly x: number; readonly y: number } = JSON.parse(ink);

  return JSON.stringify({ ...parsed, x: parsed.x + dx });
};

const active = (page: Awaited<ReturnType<typeof visit>>["page"]) =>
  page.evaluate(() => {
    const node = document.activeElement;

    return {
      tag: node?.tagName ?? "",
      item: node?.closest("[data-item]")?.getAttribute("data-item") ?? null,
    };
  });

async function seed(page: Awaited<ReturnType<typeof visit>>["page"]) {
  await page.getByRole("button", { name: "Seed", exact: true }).click();
  await expect.poll(() => page.locator("[data-item]").count()).toBe(1);
  await expect.poll(() => page.locator("[data-mark]").count()).toBe(2);
  await expect.poll(() => page.locator(".sanguine-status").textContent()).toBe("Saved");
}

type EditorPage = Awaited<ReturnType<typeof visit>>["page"];

const itemOf = (page: EditorPage, title: string) =>
  page.locator(`[data-item]:has(input[aria-label="Title of ${title}"])`);

const itemState = (page: EditorPage, title: string) =>
  itemOf(page, title).evaluate((node) => ({
    id: node.getAttribute("data-item") ?? "",
    x: Number.parseFloat(node.style.left),
    y: Number.parseFloat(node.style.top),
    translate: node.style.translate,
  }));

const boxOf = async (page: EditorPage, title: string) => {
  const box = await itemOf(page, title).boundingBox();

  if (box === null) {
    throw new Error(`The item ${title} has no box`);
  }

  return box;
};

const seedFamily = async (page: EditorPage) => {
  await page.getByRole("button", { name: "Seed family", exact: true }).click();
  await expect.poll(() => page.locator("[data-item]").count()).toBe(3);
  await expect.poll(() => page.locator(".sanguine-status").textContent()).toBe("Saved");
};

const seedPair = async (page: EditorPage) => {
  await page.getByRole("button", { name: "Seed pair", exact: true }).click();
  await expect.poll(() => page.locator("[data-item]").count()).toBe(2);
  await expect.poll(() => page.locator(".sanguine-status").textContent()).toBe("Saved");
};

const allTitles = ["Table", "Guest", "Deep"] as const;

const allStates = (page: EditorPage) =>
  Promise.all(allTitles.map((title) => itemState(page, title)));

const allBoxes = (page: EditorPage) => Promise.all(allTitles.map((title) => boxOf(page, title)));

const dragTable = async (page: EditorPage) => {
  const table = await boxOf(page, "Table");

  await page.mouse.move(table.x + 5, table.y + 5);
  await page.mouse.down();
  await page.mouse.move(table.x + 45, table.y + 25, { steps: 5 });
};

const marquee = async (page: EditorPage, titles: ReadonlyArray<string>) => {
  const boxes = await Promise.all(titles.map((title) => boxOf(page, title)));
  const left = Math.min(...boxes.map((box) => box.x)) - 12;
  const top = Math.min(...boxes.map((box) => box.y)) - 12;
  const right = Math.max(...boxes.map((box) => box.x + box.width)) + 12;
  const bottom = Math.max(...boxes.map((box) => box.y + box.height)) + 12;

  await page.mouse.move(left, top);
  await page.mouse.down();
  await page.mouse.move(right, bottom, { steps: 5 });
  await page.mouse.up();
};

const EntryRow = object({ entry: instance(Uint8Array) });

const editsIn = (file: string): Array<ReadonlyArray<StoredChange>> => {
  using database = new DatabaseSync(file, { readOnly: true });

  return database
    .prepare("SELECT entry FROM entry ORDER BY position")
    .all()
    .flatMap((row) => {
      const { entry } = parse(EntryRow, row);
      const decoded = decodeEntry(entry);

      if (!decoded.ok) {
        throw new Error("the log has an entry that nobody can read");
      }

      const { kind } = decoded.value;

      return kind.case === "edit" ? [kind.value.changes] : [];
    });
};

const changeId = ({ kind }: StoredChange): string => {
  if (kind.case === "unknown") {
    return "";
  }

  return kind.case === "deleted" ? kind.value.object.id : kind.value.objectId;
};

type LoggedChange = { readonly kind: string; readonly id: string; readonly parent?: string };

const lastEdit = (file: string): Array<LoggedChange> => {
  const edit = editsIn(file).at(-1);

  if (edit === undefined) {
    throw new Error("the log has no edit");
  }

  return edit.flatMap(({ kind }): Array<LoggedChange> => {
    if (kind.case === "unknown") {
      return [];
    }

    if (kind.case === "created" || kind.case === "moved") {
      return [{ kind: kind.case, id: kind.value.objectId, parent: kind.value.place.parentId }];
    }

    if (kind.case === "deleted") {
      return [{ kind: kind.case, id: kind.value.object.id }];
    }

    return [{ kind: kind.case, id: kind.value.objectId }];
  });
};

test("an app canvas renders its nodes through views, moves by the native point, and survives a reload", async () => {
  const { page } = await visit();

  await page.getByRole("button", { name: "Add card" }).click();
  await expect.poll(() => page.locator("[data-item]").count()).toBe(1);
  await expect.poll(() => page.locator("[data-item] article input").count()).toBe(1);
  expect(await page.locator("[data-item]").getAttribute("aria-label")).toBe("Card one");
  expect(await at(page)).toMatchObject({ x: 50, y: -100 });

  const box = await page.locator("[data-item]").boundingBox();

  if (box === null) {
    throw new Error("The card has no box");
  }

  await page.mouse.move(box.x + box.width * 0.5, box.y + box.height * 0.8);
  await page.mouse.down();
  await page.mouse.move(box.x + box.width * 0.5 + 40, box.y + box.height * 0.8 + 20, {
    steps: 5,
  });
  await page.mouse.up();

  await expect.poll(() => at(page)).toMatchObject({ x: 90, y: -80 });
  await page.getByRole("button", { name: "Pen" }).click();
  await page.mouse.move(300, 400);
  await page.mouse.down();
  await page.mouse.move(400, 420, { steps: 5 });
  await page.mouse.up();
  await expect.poll(() => page.locator("[data-mark]").count()).toBe(1);

  await page.reload();
  await expect.poll(() => page.locator("[data-item]").count()).toBe(1);
  expect(await at(page)).toMatchObject({ x: 90, y: -80 });
  await expect.poll(() => page.locator("[data-mark]").count()).toBe(1);
});

test("a marquee selects two strokes and a card, and one drag moves all three as one saved edit", async () => {
  const { page, server, file } = await visit();

  await seed(page);
  await page.mouse.move(260, 150);
  await page.mouse.down();
  await page.mouse.move(760, 320);
  await page.mouse.up();

  expect(await page.locator("[data-mark][aria-pressed='true']").count()).toBe(2);
  expect(await page.locator("[data-item][data-selected='true']").count()).toBe(1);
  expect(await transforms(page)).toEqual(["translate(0 0)", "translate(0 0)"]);

  await page.mouse.move(570, 270);
  await page.mouse.down();
  await page.mouse.move(610, 290, { steps: 5 });
  await page.mouse.up();

  await expect.poll(() => at(page)).toMatchObject({ x: 90, y: -80 });
  expect(await transforms(page)).toEqual(["translate(40 20)", "translate(40 20)"]);
  await expect.poll(() => page.locator(".sanguine-status").textContent()).toBe("Saved");

  await server[Symbol.asyncDispose]();

  expect(readLog(file)).toHaveLength(2);
  expect(readLog(file).every((line) => line.endsWith(", edit"))).toBe(true);
});

test("selecting and dropping a card with many strokes lays the drawing out once and repaints none of them", async () => {
  const { page } = await visit();
  const saved = () => page.locator(".sanguine-status").textContent();

  await page.getByRole("button", { name: "Seed many" }).click();
  await expect.poll(() => page.locator("[data-mark]").count()).toBe(100);
  await expect.poll(saved).toBe("Saved");
  await countWork(page, ".sanguine-editor");

  await page.mouse.move(260, 150);
  await page.mouse.down();
  await page.mouse.move(760, 320);
  await page.evaluate(() => takeWork());
  await page.mouse.up();
  expect(await page.locator("[data-mark][aria-pressed='true']").count()).toBe(100);
  expect(await page.locator("[data-item][data-selected='true']").count()).toBe(1);
  expect((await page.evaluate(() => takeWork())).layouts, "select").toBeLessThanOrEqual(2);

  await page.mouse.move(570, 270);
  await page.mouse.down();
  await page.mouse.move(610, 290, { steps: 5 });
  await page.evaluate(() => takeWork());
  await page.mouse.up();
  await expect.poll(() => at(page)).toMatchObject({ x: 90, y: -80 });
  await expect.poll(saved).toBe("Saved");
  expect(new Set(await transforms(page))).toEqual(new Set(["translate(40 20)"]));

  const drop = await page.evaluate(() => takeWork());
  expect(drop.layouts, "drop").toBeLessThanOrEqual(1);
  expect(drop.writes["d"] ?? 0, "no path is written again").toBe(0);
  expect(await page.locator("[data-item]").evaluate((node) => node.style.translate)).toBe("");
});

async function seedBoxAndSelectCard(page: Awaited<ReturnType<typeof visit>>["page"]) {
  await page.getByRole("button", { name: "Seed box" }).click();
  await expect.poll(() => page.locator("[data-mark]").count()).toBe(1);
  await expect.poll(() => page.locator("[data-item]").count()).toBe(1);
  await expect.poll(() => page.locator(".sanguine-status").textContent()).toBe("Saved");
  await page.mouse.move(260, 150);
  await page.mouse.down();
  await page.mouse.move(760, 320);
  await page.mouse.up();
  expect(await page.locator("[data-mark][aria-pressed='true']").count()).toBe(1);
  expect(await page.locator("[data-item][data-selected='true']").count()).toBe(1);
}

const boxEdge = async (page: Awaited<ReturnType<typeof visit>>["page"], index = 0) => {
  const bounds = await page.locator("[data-mark] [data-ink]").nth(index).boundingBox();

  if (bounds === null) {
    throw new Error("The shape has no box");
  }

  return { x: bounds.x + bounds.width / 2, y: bounds.y + 1 };
};

const inkStart = async (page: Awaited<ReturnType<typeof visit>>["page"], index = 0) => {
  const bounds = await page.locator("[data-mark] [data-ink]").nth(index).boundingBox();

  if (bounds === null) {
    throw new Error("The shape has no box");
  }

  return { x: bounds.x + 2, y: bounds.y + 2 };
};

test("a drag by a selected box moves the card with it live and as one saved edit", async () => {
  const { page, server, file } = await visit();

  await seedBoxAndSelectCard(page);
  const card = page.locator("[data-item]");
  const from = await boxEdge(page);

  await page.mouse.move(from.x, from.y);
  await page.mouse.down();
  await page.mouse.move(from.x + 40, from.y + 20, { steps: 5 });
  const liveCard = await card.evaluate((node) => node.style.translate);
  const liveBox = await transforms(page);
  await page.mouse.up();
  await expect.poll(() => page.locator(".sanguine-status").textContent()).toBe("Saved");

  expect.soft(liveCard, "the card moves live with the box").toBe("40px 20px");
  expect.soft(liveBox, "the box moves live").toEqual(["translate(40 20)"]);
  expect.soft(await at(page), "the card is saved at its new place").toMatchObject({
    x: 90,
    y: -80,
  });
  expect
    .soft(await transforms(page), "the box is saved at its new place")
    .toEqual(["translate(40 20)"]);

  await server[Symbol.asyncDispose]();

  expect.soft(readLog(file), "the seed and one drag").toHaveLength(2);
  expect.soft(readLog(file).every((line) => line.endsWith(", edit"))).toBe(true);
});

test("a drag by an ellipse or an arrow moves the rest of their selection with a card", async () => {
  const { page, server, file } = await visit();

  await page.getByRole("button", { name: "Add card" }).click();
  await expect.poll(() => page.locator("[data-item]").count()).toBe(1);
  await expect.poll(() => page.locator(".sanguine-status").textContent()).toBe("Saved");

  await page.getByRole("button", { name: "Ellipse" }).click();
  await page.mouse.move(300, 400);
  await page.mouse.down();
  await page.mouse.move(380, 450, { steps: 5 });
  await page.mouse.up();
  await page.getByRole("button", { name: "Arrow" }).click();
  await page.mouse.move(420, 400);
  await page.mouse.down();
  await page.mouse.move(500, 440, { steps: 5 });
  await page.mouse.up();
  await page.getByRole("button", { name: "Select" }).click();
  await expect.poll(() => page.locator("[data-mark]").count()).toBe(2);
  await expect.poll(() => page.locator(".sanguine-status").textContent()).toBe("Saved");

  await page.mouse.move(260, 150);
  await page.mouse.down();
  await page.mouse.move(760, 480);
  await page.mouse.up();
  expect(await page.locator("[data-mark][aria-pressed='true']").count()).toBe(2);
  expect(await page.locator("[data-item][data-selected='true']").count()).toBe(1);
  expect(await page.locator("[data-corner]").count(), "no handles with the card").toBe(0);

  const card = page.locator("[data-item]");
  const from = await boxEdge(page, 0);

  await page.mouse.move(from.x, from.y);
  await page.mouse.down();
  await page.mouse.move(from.x + 40, from.y + 20, { steps: 5 });
  expect.soft(await card.evaluate((node) => node.style.translate), "live card").toBe("40px 20px");
  expect
    .soft(await transforms(page), "live ellipse and arrow")
    .toEqual(["translate(40 20)", "translate(40 20)"]);
  await page.mouse.up();
  await expect.poll(() => page.locator(".sanguine-status").textContent()).toBe("Saved");
  expect.soft(await at(page)).toMatchObject({ x: 90, y: -80 });
  expect.soft(await transforms(page)).toEqual(["translate(40 20)", "translate(40 20)"]);

  const arrow = await inkStart(page, 1);

  await page.mouse.move(arrow.x, arrow.y);
  await page.mouse.down();
  await page.mouse.move(arrow.x + 20, arrow.y + 10, { steps: 5 });
  expect
    .soft(await card.evaluate((node) => node.style.translate), "live card on arrow")
    .toBe("20px 10px");
  await page.mouse.up();
  await expect.poll(() => page.locator(".sanguine-status").textContent()).toBe("Saved");
  expect.soft(await at(page)).toMatchObject({ x: 110, y: -70 });
  expect.soft(await transforms(page)).toEqual(["translate(60 30)", "translate(60 30)"]);

  await server[Symbol.asyncDispose]();

  expect.soft(readLog(file), "the card, two shapes and two drags").toHaveLength(5);
  expect.soft(readLog(file).every((line) => line.endsWith(", edit"))).toBe(true);
});

test("a drag by one of two selected boxes moves the other box and a card together", async () => {
  const { page, server, file } = await visit();

  await page.getByRole("button", { name: "Seed box" }).click();
  await expect.poll(() => page.locator("[data-mark]").count()).toBe(1);
  await expect.poll(() => page.locator("[data-item]").count()).toBe(1);
  await expect.poll(() => page.locator(".sanguine-status").textContent()).toBe("Saved");

  await page.getByRole("button", { name: "Rectangle" }).click();
  await page.mouse.move(300, 400);
  await page.mouse.down();
  await page.mouse.move(380, 450, { steps: 5 });
  await page.mouse.up();
  await page.getByRole("button", { name: "Select" }).click();
  await expect.poll(() => page.locator("[data-mark]").count()).toBe(2);
  await expect.poll(() => page.locator(".sanguine-status").textContent()).toBe("Saved");

  await page.mouse.move(260, 150);
  await page.mouse.down();
  await page.mouse.move(760, 480);
  await page.mouse.up();
  expect(await page.locator("[data-mark][aria-pressed='true']").count()).toBe(2);
  expect(await page.locator("[data-item][data-selected='true']").count()).toBe(1);
  expect(await page.locator("[data-corner]").count(), "no handles with two boxes").toBe(0);

  const card = page.locator("[data-item]");
  const from = await boxEdge(page, 0);

  await page.mouse.move(from.x, from.y);
  await page.mouse.down();
  await page.mouse.move(from.x + 40, from.y + 20, { steps: 5 });
  expect.soft(await card.evaluate((node) => node.style.translate), "live card").toBe("40px 20px");
  expect
    .soft(await transforms(page), "live boxes")
    .toEqual(["translate(40 20)", "translate(40 20)"]);
  await page.mouse.up();
  await expect.poll(() => page.locator(".sanguine-status").textContent()).toBe("Saved");
  expect.soft(await at(page)).toMatchObject({ x: 90, y: -80 });
  expect.soft(await transforms(page)).toEqual(["translate(40 20)", "translate(40 20)"]);

  await server[Symbol.asyncDispose]();

  expect.soft(readLog(file), "the seed, one drawn box and one drag").toHaveLength(3);
  expect.soft(readLog(file).every((line) => line.endsWith(", edit"))).toBe(true);
});

test("a box selected with a card after zoom drags both by canvas distance and keeps no handles", async () => {
  const { page, server, file } = await visit();

  await page.getByRole("button", { name: "Seed box" }).click();
  await expect.poll(() => page.locator("[data-mark]").count()).toBe(1);
  await expect.poll(() => page.locator("[data-item]").count()).toBe(1);
  await expect.poll(() => page.locator(".sanguine-status").textContent()).toBe("Saved");
  await page.locator("svg.sanguine-paper").evaluate((svg) => {
    svg.dispatchEvent(
      new WheelEvent("wheel", {
        deltaY: -500 * Math.log(2),
        clientX: 500,
        clientY: 300,
        bubbles: true,
        cancelable: true,
      }),
    );
  });
  await expect
    .poll(() => page.getByRole("button", { name: /Fit the drawing, now 200%/u }).count())
    .toBe(1);

  const from = await boxEdge(page);
  const card = page.locator("[data-item]");
  const box = await card.boundingBox();

  if (box === null) {
    throw new Error("The card has no box");
  }

  await page.mouse.click(from.x, from.y);
  expect(await page.locator("[data-corner]").count(), "the box alone has handles").toBe(4);
  await page.keyboard.down("Shift");
  await page.mouse.click(box.x + box.width / 2, box.y + box.height * 0.8);
  await page.keyboard.up("Shift");
  expect(await page.locator("[data-item][data-selected='true']").count()).toBe(1);
  expect(await page.locator("[data-mark][aria-pressed='true']").count()).toBe(1);
  expect(await page.locator("[data-corner]").count(), "no handles with the card").toBe(0);

  await page.mouse.move(from.x, from.y);
  await page.mouse.down();
  await page.mouse.move(from.x + 40, from.y + 20, { steps: 5 });
  expect.soft(await card.evaluate((node) => node.style.translate), "live card").toBe("20px 10px");
  expect.soft(await transforms(page), "live box").toEqual(["translate(20 10)"]);
  expect.soft(await page.locator("[data-corner]").count(), "no handles during drag").toBe(0);
  await page.mouse.up();
  await expect.poll(() => page.locator(".sanguine-status").textContent()).toBe("Saved");
  expect.soft(await at(page)).toMatchObject({ x: 70, y: -90 });
  expect.soft(await transforms(page)).toEqual(["translate(20 10)"]);
  expect.soft(await page.locator("[data-corner]").count(), "no handles after drop").toBe(0);

  await server[Symbol.asyncDispose]();

  expect.soft(readLog(file), "the seed and one drag").toHaveLength(2);
  expect.soft(readLog(file).every((line) => line.endsWith(", edit"))).toBe(true);
});

test("a box selected with a card shows no handles until the card is deselected", async () => {
  const { page } = await visit();

  await seedBoxAndSelectCard(page);
  expect.soft(await page.locator("[data-corner]").count(), "no handles with the card").toBe(0);

  const from = await boxEdge(page);

  await page.mouse.move(from.x, from.y);
  await page.mouse.down();
  await page.mouse.move(from.x + 20, from.y + 10, { steps: 3 });
  expect.soft(await page.locator("[data-corner]").count(), "no handles during the drag").toBe(0);
  await page.mouse.up();
  await expect.poll(() => page.locator(".sanguine-status").textContent()).toBe("Saved");
  expect.soft(await page.locator("[data-corner]").count(), "no handles after the drop").toBe(0);

  const card = await page.locator("[data-item]").boundingBox();

  if (card === null) {
    throw new Error("The card has no box");
  }

  await page.keyboard.down("Shift");
  await page.mouse.click(card.x + card.width / 2, card.y + card.height * 0.8);
  await page.keyboard.up("Shift");

  expect(await page.locator("[data-item][data-selected='true']").count()).toBe(0);
  expect(await page.locator("[data-mark][aria-pressed='true']").count()).toBe(1);
  expect(await page.locator("[data-corner]").count(), "the box alone has handles").toBe(4);
});

test("a box dropped together with a card keeps its frame around it and has no corners", async () => {
  const { page } = await visit();

  await page.getByRole("button", { name: "Seed box" }).click();
  await expect.poll(() => page.locator("[data-mark]").count()).toBe(1);
  await expect.poll(() => page.locator(".sanguine-status").textContent()).toBe("Saved");
  await page.mouse.move(260, 150);
  await page.mouse.down();
  await page.mouse.move(760, 320);
  await page.mouse.up();
  await page.mouse.move(570, 270);
  await page.mouse.down();
  await page.mouse.move(610, 290, { steps: 5 });
  await page.mouse.up();
  await expect.poll(() => at(page)).toMatchObject({ x: 90, y: -80 });

  const mark = page.locator("[data-mark]");
  const frame = await mark.locator("rect").boundingBox();
  const ink = await mark.locator("[data-ink]").boundingBox();

  if (frame === null || ink === null) {
    throw new Error("The box or its frame is not there");
  }

  expect(frame.x + frame.width / 2).toBeCloseTo(ink.x + ink.width / 2, 0);
  expect(frame.y + frame.height / 2).toBeCloseTo(ink.y + ink.height / 2, 0);
  expect(ink.x, "the box moved with the card").toBeCloseTo(340, -1);
  expect(await page.locator("[data-corner]").count()).toBe(0);
});

test("typing, selecting text with the mouse and arrow keys inside the input never moves or deletes the card", async () => {
  const { page } = await visit();

  await seed(page);
  const card = page.locator("[data-item]");
  const id = await card.getAttribute("data-item");
  const input = card.locator("input");

  await page.mouse.click(570, 270);
  expect(await page.locator("[data-item][data-selected='true']").count()).toBe(1);
  await input.click();
  await page.keyboard.type("Z");
  expect(await input.inputValue()).toContain("Z");

  const box = await input.boundingBox();

  if (box === null) {
    throw new Error("The input has no box");
  }

  await page.mouse.move(box.x + box.width - 2, box.y + box.height / 2);
  await page.mouse.down();
  await page.mouse.move(box.x + 2, box.y + box.height / 2, { steps: 5 });
  await page.mouse.up();
  await page.keyboard.press("ArrowLeft");
  await page.keyboard.press("ArrowRight");
  await page.keyboard.press("Backspace");
  await page.keyboard.press("Delete");

  expect(await active(page)).toEqual({ tag: "INPUT", item: id });
  expect(await input.inputValue()).not.toBe("Card oneZ");
  expect(await at(page)).toMatchObject({ x: 50, y: -100 });
  expect(await card.count()).toBe(1);
  expect(await page.locator("[data-mark]").count()).toBe(2);
});

test("Delete with a card selected and no input focused removes it", async () => {
  const { page } = await visit();

  await seed(page);
  const id = await page.locator("[data-item]").getAttribute("data-item");

  await page.mouse.click(570, 270);
  expect(await page.locator("[data-item][data-selected='true']").count()).toBe(1);
  expect(await active(page)).toEqual({ tag: "DIV", item: id });

  await page.keyboard.press("Delete");
  await expect.poll(() => page.locator("[data-item]").count()).toBe(0);
  await expect
    .poll(
      () => page.locator("svg.sanguine-paper").evaluate((node) => node === document.activeElement),
      {
        timeout: 2000,
      },
    )
    .toBe(true);
  expect(await page.locator("[data-mark]").count()).toBe(2);
  await expect.poll(() => page.locator(".sanguine-status").textContent()).toBe("Saved");

  await page.reload();
  await expect.poll(() => page.locator("[data-mark]").count()).toBe(2);
  expect(await page.locator("[data-item]").count()).toBe(0);
});

test("a stroke from somebody else does not say that you wrote it", async () => {
  const { page, port } = await visit();
  const peer = await openTab(port, Board.name);

  await sees(() => peer.picture().connection, "live");

  const written = writeChanges(
    Board,
    [
      Stroke.create({
        ink: JSON.stringify({ d: "M-200 -100H-100", x: 0, y: 0, width: 4, color: "white" }),
      }),
    ],
    () => "stroke-1",
  );

  if (written.tag !== "changes") {
    throw new Error(written.message);
  }

  await peer.add({ kind: "changes", changes: written.changes });
  const mark = page.locator("[data-mark]");

  await expect.poll(() => mark.count()).toBe(1);
  expect(await mark.getAttribute("aria-label")).toBe("Stroke 1, white");
});

test("focus stays in the drawing when somebody else deletes the focused card", async () => {
  const { page, port } = await visit();

  await seed(page);
  const id = await page.locator("[data-item]").getAttribute("data-item");

  await page.mouse.click(570, 270);
  expect(await active(page)).toEqual({ tag: "DIV", item: id });

  const peer = await openTab(port, Board.name);

  await sees(() => peer.picture().connection, "live");
  await peer.add({
    kind: "changes",
    changes: [
      {
        seenUpTo: 0,
        kind: {
          case: "delete",
          value: { objectId: id ?? "", from: { parentId: "" } },
        },
      },
    ],
  });
  await expect.poll(() => page.locator("[data-item]").count()).toBe(0);
  await expect
    .poll(
      () => page.locator("svg.sanguine-paper").evaluate((node) => node === document.activeElement),
      {
        timeout: 2000,
      },
    )
    .toBe(true);
});

test("Tab reaches the card and its input, and focus is visible", async () => {
  const { page } = await visit();

  await seed(page);
  const id = await page.locator("[data-item]").getAttribute("data-item");

  await page.locator("svg.sanguine-paper").focus();
  await page.keyboard.press("Tab");
  await page.keyboard.press("Tab");
  await page.keyboard.press("Tab");

  expect(await active(page)).toEqual({ tag: "DIV", item: id });
  expect(
    await page.locator("[data-item]").evaluate((node) => getComputedStyle(node).outlineStyle),
  ).not.toBe("none");

  await page.keyboard.press("Tab");
  expect(await active(page)).toEqual({ tag: "INPUT", item: id });
  expect(
    await page.locator("[data-item] input").evaluate((node) => getComputedStyle(node).outlineStyle),
  ).not.toBe("none");
});

test("at 200% zoom and after panning, a drag moves the card by the right distance in canvas units", async () => {
  const { page } = await visit();

  await seed(page);
  await page.locator("svg.sanguine-paper").evaluate((svg) => {
    svg.dispatchEvent(
      new WheelEvent("wheel", {
        deltaY: -500 * Math.log(2),
        clientX: 500,
        clientY: 300,
        bubbles: true,
        cancelable: true,
      }),
    );
  });
  await expect
    .poll(() => page.getByRole("button", { name: /Fit the drawing, now 200%/u }).count())
    .toBe(1);

  await page.getByRole("button", { name: "Hand" }).click();
  await page.mouse.move(250, 400);
  await page.mouse.down();
  await page.mouse.move(150, 350, { steps: 5 });
  await page.mouse.up();
  await page.getByRole("button", { name: "Select" }).click();

  const scale = await page
    .locator("svg.sanguine-paper")
    .evaluate((svg: SVGSVGElement) => svg.clientWidth / svg.viewBox.baseVal.width);

  expect(scale).toBeCloseTo(2);
  const box = await page.locator("[data-item]").boundingBox();

  if (box === null) {
    throw new Error("The card has no box");
  }

  const start = await at(page);
  const from = { x: box.x + box.width * 0.2, y: box.y + box.height * 0.8 };
  const screen = { x: 60, y: -30 };

  await page.mouse.move(from.x, from.y);
  await page.mouse.down();
  await page.mouse.move(from.x + screen.x, from.y + screen.y, { steps: 5 });
  await page.mouse.up();

  await expect
    .poll(async () => {
      const end = await at(page);

      return { x: end.x - start.x, y: end.y - start.y };
    })
    .toEqual({ x: screen.x / scale, y: screen.y / scale });
});

test("a hand that slips in a click on a card moves nothing at any zoom, and a small drag starts without a jump", async () => {
  const { page, server, file } = await visit();

  await seed(page);
  const card = page.locator("[data-item]");
  const moved = () => card.evaluate((node) => Number.parseFloat(node.style.translate || "0"));

  const press = async () => {
    const box = (await card.boundingBox()) ?? expect.fail("The card has no box");
    const from = { x: box.x + box.width * 0.5, y: box.y + box.height * 0.8 };
    await page.mouse.move(from.x, from.y);
    await page.mouse.down();

    return from;
  };

  await page.mouse.move(260, 150);
  await page.mouse.down();
  await page.mouse.move(760, 320);
  await page.mouse.up();
  expect(await page.locator("[data-mark][aria-pressed='true']").count()).toBe(2);

  for (const zoom of [1, 2]) {
    await page.locator("svg.sanguine-paper").evaluate((svg, by) => {
      const deltaY = -500 * Math.log(by);
      const at = { clientX: 500, clientY: 300 };
      svg.dispatchEvent(
        new WheelEvent("wheel", { deltaY, ...at, bubbles: true, cancelable: true }),
      );
    }, zoom);

    const clicked = await press();
    await page.mouse.move(clicked.x + 2, clicked.y + 2);
    expect(await moved(), "a slip shows no move").toBe(0);
    await page.mouse.up();
    expect(await at(page)).toMatchObject({ x: 50, y: -100 });
    expect(await transforms(page)).toEqual(["translate(0 0)", "translate(0 0)"]);
    expect(await page.locator("[data-mark][aria-pressed='true']").count()).toBe(0);
    expect(await card.getAttribute("data-selected"), "the click selects the card").toBe("true");

    const from = await press();
    const steps: Array<number> = [];
    let last = 0;

    for (let x = 1; x <= 20; x++) {
      await page.mouse.move(from.x + x, from.y);
      const now = (await moved()) * zoom;
      steps.push(now - last);
      last = now;
    }

    expect(Math.max(...steps), "no jump").toBeLessThan(2);
    expect(last, "the card is under the pointer again").toBeCloseTo(20);
    await page.keyboard.press("Escape");
    await page.mouse.up();
    expect(await moved()).toBe(0);
  }

  await server[Symbol.asyncDispose]();
  expect(readLog(file), "only the seed is saved").toHaveLength(1);
});

test("touch drags a card in a 390px page", async (context) => {
  if (browserName() !== "chromium") {
    context.skip();
  }

  const { page } = await visit({ viewport: { width: 390, height: 844 }, hasTouch: true });

  await seed(page);

  const scale = await page
    .locator("svg.sanguine-paper")
    .evaluate((svg: SVGSVGElement) => svg.clientWidth / svg.viewBox.baseVal.width);

  const box = await page.locator("[data-item]").boundingBox();

  if (box === null) {
    throw new Error("The card has no box");
  }

  const start = await at(page);
  const from = { x: box.x + box.width * 0.25, y: box.y + box.height * 0.8 };
  const screen = { x: 30, y: 20 };
  const session = await page.context().newCDPSession(page);

  await session.send("Input.dispatchTouchEvent", {
    type: "touchStart",
    touchPoints: [{ x: from.x, y: from.y, id: 0 }],
  });
  await session.send("Input.dispatchTouchEvent", {
    type: "touchMove",
    touchPoints: [{ x: from.x + screen.x, y: from.y + screen.y, id: 0 }],
  });
  await session.send("Input.dispatchTouchEvent", { type: "touchEnd", touchPoints: [] });

  await expect
    .poll(async () => {
      const end = await at(page);

      return {
        x: Math.round((end.x - start.x) * 10) / 10,
        y: Math.round((end.y - start.y) * 10) / 10,
      };
    })
    .toEqual({
      x: Math.round((screen.x / scale) * 10) / 10,
      y: Math.round((screen.y / scale) * 10) / 10,
    });
});

test("a drag holds every selected node, refuses an agent there, and lets go after the drop", async () => {
  const before = Promise.withResolvers<void>();
  const after = Promise.withResolvers<void>();
  let heldAnswer: string | undefined;
  let afterAnswer: string | undefined;

  const hitter = defineAgent(Board, {
    name: "Hitter",
    task: "Try to move the card",
    run: async (canvas) => {
      await before.promise;

      const card = canvas.list(Card)[0];

      if (card === undefined) {
        heldAnswer = "no card";

        return;
      }

      let first = await canvas.edit(Card.update(card, { title: card.title }));

      for (let tries = 0; first.status === "saved" && tries < 500; tries += 1) {
        first = await canvas.edit(Card.update(card, { title: card.title }));
      }

      heldAnswer = first.status === "refused" ? first.code : first.status;

      await after.promise;

      const now = canvas.list(Card)[0];

      if (now === undefined) {
        afterAnswer = "no card";

        return;
      }

      let second = await canvas.edit(Card.move(now, { x: now.x + 10, y: now.y }));

      for (
        let tries = 0;
        second.status === "refused" && second.code === "held" && tries < 500;
        tries += 1
      ) {
        second = await canvas.edit(Card.move(now, { x: now.x + 10, y: now.y }));
      }

      afterAnswer = second.status === "refused" ? second.code : second.status;
    },
  });

  const { page, server } = await visit({ agents: [hitter] });

  await page.getByRole("button", { name: "Add card" }).click();
  await expect.poll(() => page.locator("[data-item]").count()).toBe(1);

  const started = await fetch(`${server.url}/sanguine/agents/Hitter`, {
    method: "POST",
    headers: { origin: server.url },
  });

  expect(started.status).toBe(202);

  const box = await page.locator("[data-item]").boundingBox();

  if (box === null) {
    throw new Error("The card has no box");
  }

  const from = { x: box.x + box.width * 0.5, y: box.y + box.height * 0.8 };

  await page.mouse.move(from.x, from.y);
  await page.mouse.down();
  await page.mouse.move(from.x + 40, from.y + 20, { steps: 5 });
  before.resolve();
  await expect.poll(() => heldAnswer).toBe("held");
  await page.mouse.up();
  await expect.poll(() => at(page)).toMatchObject({ x: 90, y: -80 });
  await expect.poll(() => page.locator(".sanguine-status").textContent()).toBe("Saved");
  after.resolve();
  await expect.poll(() => afterAnswer).toBe("saved");
  await expect.poll(() => at(page)).toMatchObject({ x: 100, y: -80 });
});

test("a drag holds a selected stroke, refuses an agent there, and lets go after the drop", async () => {
  const before = Promise.withResolvers<void>();
  const after = Promise.withResolvers<void>();
  let heldAnswer: string | undefined;
  let afterAnswer: string | undefined;

  const hitter = defineAgent(Board, {
    name: "Hitter",
    task: "Try to move the stroke",
    run: async (canvas) => {
      await before.promise;

      const stroke = canvas.list(Stroke)[0];

      if (stroke === undefined) {
        heldAnswer = "no stroke";

        return;
      }

      let first = await canvas.edit(Stroke.update(stroke, { ink: stroke.ink }));

      for (let tries = 0; first.status === "saved" && tries < 500; tries += 1) {
        first = await canvas.edit(Stroke.update(stroke, { ink: stroke.ink }));
      }

      heldAnswer = first.status === "refused" ? first.code : first.status;

      await after.promise;

      const now = canvas.list(Stroke)[0];

      if (now === undefined) {
        afterAnswer = "no stroke";

        return;
      }

      const ink = shifted(now.ink, 10);
      let second = await canvas.edit(Stroke.update(now, { ink }));

      for (
        let tries = 0;
        second.status === "refused" && second.code === "held" && tries < 500;
        tries += 1
      ) {
        second = await canvas.edit(Stroke.update(now, { ink }));
      }

      afterAnswer = second.status === "refused" ? second.code : second.status;
    },
  });

  const { page, server } = await visit({ agents: [hitter] });

  await seed(page);
  await page.mouse.move(280, 170);
  await page.mouse.down();
  await page.mouse.move(420, 220);
  await page.mouse.up();
  expect(await page.locator("[data-mark][aria-pressed='true']").count()).toBe(1);

  const started = await fetch(`${server.url}/sanguine/agents/Hitter`, {
    method: "POST",
    headers: { origin: server.url },
  });

  expect(started.status).toBe(202);

  const from = await inkStart(page, 0);

  await page.mouse.move(from.x, from.y);
  await page.mouse.down();
  await page.mouse.move(from.x + 40, from.y + 20, { steps: 5 });
  before.resolve();
  await expect.poll(() => heldAnswer).toBe("held");
  await page.mouse.up();
  await expect.poll(() => transforms(page)).toEqual(["translate(40 20)", "translate(0 0)"]);
  await expect.poll(() => page.locator(".sanguine-status").textContent()).toBe("Saved");
  after.resolve();
  await expect.poll(() => afterAnswer).toBe("saved");
  await expect.poll(() => transforms(page)).toEqual(["translate(50 20)", "translate(0 0)"]);
});

test("a drag holds the card first when more than 100 nodes are selected", async () => {
  const before = Promise.withResolvers<void>();
  let heldAnswer: string | undefined;

  const hitter = defineAgent(Board, {
    name: "Hitter",
    task: "Try to move the card",
    run: async (canvas) => {
      await before.promise;

      const card = canvas.list(Card)[0];

      if (card === undefined) {
        heldAnswer = "no card";

        return;
      }

      let answer = await canvas.edit(Card.update(card, { title: card.title }));

      for (let tries = 0; answer.status === "saved" && tries < 500; tries += 1) {
        answer = await canvas.edit(Card.update(card, { title: card.title }));
      }

      heldAnswer = answer.status === "refused" ? answer.code : answer.status;
    },
  });

  const { page, server } = await visit({ agents: [hitter] });

  await page.getByRole("button", { name: "Seed many" }).click();
  await expect.poll(() => page.locator("[data-item]").count()).toBe(1);
  await expect.poll(() => page.locator("[data-mark]").count()).toBe(100);
  await expect.poll(() => page.locator(".sanguine-status").textContent()).toBe("Saved");

  await page.mouse.move(260, 150);
  await page.mouse.down();
  await page.mouse.move(760, 320);
  await page.mouse.up();

  expect(await page.locator("[data-mark][aria-pressed='true']").count()).toBe(100);
  expect(await page.locator("[data-item][data-selected='true']").count()).toBe(1);

  const started = await fetch(`${server.url}/sanguine/agents/Hitter`, {
    method: "POST",
    headers: { origin: server.url },
  });

  expect(started.status).toBe(202);

  const box = await page.locator("[data-item]").boundingBox();

  if (box === null) {
    throw new Error("The card has no box");
  }

  const from = { x: box.x + box.width * 0.5, y: box.y + box.height * 0.8 };

  await page.mouse.move(from.x, from.y);
  await page.mouse.down();
  await page.mouse.move(from.x + 40, from.y + 20, { steps: 5 });
  before.resolve();
  await expect.poll(() => heldAnswer, { timeout: 3000 }).toBe("held");
  await page.mouse.up();
});

test("a nudge with the arrow keys takes a hold and lets it go after the save is decided", async () => {
  const before = Promise.withResolvers<void>();
  const after = Promise.withResolvers<void>();
  let heldAnswer: string | undefined;
  let afterAnswer: string | undefined;

  const nudger = defineAgent(Board, {
    name: "Nudger",
    task: "Try to move the card",
    run: async (canvas) => {
      await before.promise;

      const card = canvas.list(Card)[0];

      if (card === undefined) {
        heldAnswer = "no card";

        return;
      }

      let first = await canvas.edit(Card.update(card, { title: card.title }));

      for (let tries = 0; first.status === "saved" && tries < 500; tries += 1) {
        first = await canvas.edit(Card.update(card, { title: card.title }));
      }

      heldAnswer = first.status === "refused" ? first.code : first.status;

      await after.promise;

      const now = canvas.list(Card)[0];

      if (now === undefined) {
        afterAnswer = "no card";

        return;
      }

      let second = await canvas.edit(Card.move(now, { x: now.x + 10, y: now.y }));

      for (
        let tries = 0;
        second.status === "refused" && second.code === "held" && tries < 500;
        tries += 1
      ) {
        second = await canvas.edit(Card.move(now, { x: now.x + 10, y: now.y }));
      }

      afterAnswer = second.status === "refused" ? second.code : second.status;
    },
  });

  const { page, server } = await visit({ agents: [nudger] });

  await page.getByRole("button", { name: "Add card" }).click();
  await expect.poll(() => page.locator("[data-item]").count()).toBe(1);

  const started = await fetch(`${server.url}/sanguine/agents/Nudger`, {
    method: "POST",
    headers: { origin: server.url },
  });

  expect(started.status).toBe(202);

  await page.mouse.click(570, 270);
  await page.keyboard.down("ArrowRight");
  await expect
    .poll(() => page.locator("[data-item]").evaluate((node) => node.style.translate))
    .toBe("1px");
  before.resolve();
  await expect.poll(() => heldAnswer).toBe("held");
  await page.keyboard.up("ArrowRight");
  await expect.poll(() => at(page)).toMatchObject({ x: 51, y: -100 });
  await expect.poll(() => page.locator(".sanguine-status").textContent()).toBe("Saved");
  after.resolve();
  await expect.poll(() => afterAnswer).toBe("saved");
  await expect.poll(() => at(page)).toMatchObject({ x: 61, y: -100 });
});

test("a refused drop goes back to the newest saved place", async () => {
  const { page, port } = await visit();

  await seed(page);
  const id = await page.locator("[data-item]").getAttribute("data-item");
  const peer = await openTab(port, Board.name);

  await sees(() => peer.picture().connection, "live");

  const box = await page.locator("[data-item]").boundingBox();

  if (box === null) {
    throw new Error("The card has no box");
  }

  const from = { x: box.x + box.width * 0.2, y: box.y + box.height * 0.8 };

  await page.mouse.move(from.x, from.y);
  await page.mouse.down();
  await page.mouse.move(from.x + 30, from.y + 20, { steps: 5 });
  await peer.add({
    kind: "changes",
    changes: [
      {
        seenUpTo: 0,
        kind: {
          case: "setPoint",
          value: {
            objectId: id ?? "",
            from: { parentId: "" },
            point: { x: 120 * 64, y: -100 * 64 },
          },
        },
      },
    ],
  });
  await sees(() => peer.picture().list.at(-1)?.state, "saved");
  await expect.poll(() => at(page)).toMatchObject({ x: 120, y: -100 });

  await page.evaluate(() => {
    window.refuseMove = true;
  });
  await page.mouse.up();
  await expect
    .poll(() => page.locator("[data-item]").evaluate((node) => node.style.translate))
    .toBe("");
  await expect.poll(() => at(page)).toMatchObject({ x: 120, y: -100 });
  await expect
    .poll(() => page.evaluate(() => window.reported.join(" ")))
    .toContain("x of card must be a number of pixels");
});

test("an agent edit is refused while a person types in the card through useHold", async () => {
  const before = Promise.withResolvers<void>();
  const after = Promise.withResolvers<void>();
  let heldAnswer: string | undefined;
  let afterAnswer: string | undefined;

  const typist = defineAgent(Board, {
    name: "Typist",
    task: "Try to move the card",
    run: async (canvas) => {
      await before.promise;

      const card = canvas.list(Card)[0];

      if (card === undefined) {
        heldAnswer = "no card";

        return;
      }

      let first = await canvas.edit(Card.update(card, { title: card.title }));

      for (let tries = 0; first.status === "saved" && tries < 500; tries += 1) {
        first = await canvas.edit(Card.update(card, { title: card.title }));
      }

      heldAnswer = first.status === "refused" ? first.code : first.status;

      await after.promise;

      const now = canvas.list(Card)[0];

      if (now === undefined) {
        afterAnswer = "no card";

        return;
      }

      let second = await canvas.edit(Card.move(now, { x: now.x + 10, y: now.y }));

      for (
        let tries = 0;
        second.status === "refused" && second.code === "held" && tries < 500;
        tries += 1
      ) {
        second = await canvas.edit(Card.move(now, { x: now.x + 10, y: now.y }));
      }

      afterAnswer = second.status === "refused" ? second.code : second.status;
    },
  });

  const { page, server } = await visit({ agents: [typist] });

  await page.getByRole("button", { name: "Add card" }).click();
  await expect.poll(() => page.locator("[data-item]").count()).toBe(1);

  const started = await fetch(`${server.url}/sanguine/agents/Typist`, {
    method: "POST",
    headers: { origin: server.url },
  });

  expect(started.status).toBe(202);

  const input = page.locator("[data-item] input");

  await input.click();
  await page.keyboard.type("Z");
  expect(await input.inputValue()).toBe("Card oneZ");
  before.resolve();
  await expect.poll(() => heldAnswer).toBe("held");

  await input.evaluate((node: HTMLInputElement) => {
    node.blur();
  });
  after.resolve();
  await expect.poll(() => afterAnswer).toBe("saved");
  await expect.poll(() => at(page)).toMatchObject({ x: 60, y: -100 });
});

test("dragging a table moves every node inside it live and after the save, and the edit names only the table", async () => {
  const { page, server, file } = await visit();

  await seedFamily(page);
  const before = await allBoxes(page);
  const ids = await allStates(page);

  await dragTable(page);
  await expect
    .poll(async () => (await allStates(page)).map(({ translate }) => translate))
    .toEqual(["40px 20px", "40px 20px", "40px 20px"]);
  const live = await allBoxes(page);
  await page.mouse.up();
  await expect.poll(() => page.locator(".sanguine-status").textContent()).toBe("Saved");
  await expect
    .poll(async () => (await allStates(page)).map(({ x, y }) => [x, y]))
    .toEqual([
      [90, -80],
      [100, -90],
      [110, -100],
    ]);
  await expect
    .poll(async () => (await allStates(page)).map(({ translate }) => translate))
    .toEqual(["", "", ""]);
  const saved = await allBoxes(page);

  for (const [at, box] of before.entries()) {
    expect(live[at]?.x).toBeCloseTo(box.x + 40, 0);
    expect(live[at]?.y).toBeCloseTo(box.y + 20, 0);
    expect(saved[at]?.x).toBeCloseTo(live[at]?.x ?? 0, 0);
    expect(saved[at]?.y).toBeCloseTo(live[at]?.y ?? 0, 0);
  }

  await server[Symbol.asyncDispose]();

  expect(lastEdit(file)).toEqual([{ kind: "pointSet", id: ids[0]?.id }]);
});

test("arrow keys move a table with every node inside it and save only the table", async () => {
  const { page, server, file } = await visit();

  await seedFamily(page);
  const table = await boxOf(page, "Table");

  await page.mouse.click(table.x + 5, table.y + 5);
  expect(await itemOf(page, "Table").getAttribute("data-selected")).toBe("true");
  await page.keyboard.down("ArrowRight");
  await expect
    .poll(async () => (await allStates(page)).map(({ translate }) => translate))
    .toEqual(["1px", "1px", "1px"]);
  await page.keyboard.up("ArrowRight");
  await expect.poll(() => page.locator(".sanguine-status").textContent()).toBe("Saved");
  await expect.poll(async () => (await allStates(page)).map(({ x }) => x)).toEqual([51, 61, 71]);
  const ids = await allStates(page);

  await server[Symbol.asyncDispose]();

  expect(lastEdit(file)).toEqual([{ kind: "pointSet", id: ids[0]?.id }]);
});

test("a selected table and its guests move once together, by pointer and arrow keys, and the edit names only the table", async () => {
  const { page, server, file } = await visit();

  await seedFamily(page);
  await marquee(page, allTitles);
  expect(await page.locator("[data-item][data-selected='true']").count()).toBe(3);
  const ids = await allStates(page);

  await dragTable(page);
  await expect
    .poll(async () => (await allStates(page)).map(({ translate }) => translate))
    .toEqual(["40px 20px", "40px 20px", "40px 20px"]);
  await page.mouse.up();
  await expect.poll(() => page.locator(".sanguine-status").textContent()).toBe("Saved");
  await expect
    .poll(async () => (await allStates(page)).map(({ x, y }) => [x, y]))
    .toEqual([
      [90, -80],
      [100, -90],
      [110, -100],
    ]);

  await page.keyboard.down("ArrowRight");
  await expect
    .poll(async () => (await allStates(page)).map(({ translate }) => translate))
    .toEqual(["1px", "1px", "1px"]);
  await page.keyboard.up("ArrowRight");
  await expect.poll(() => page.locator(".sanguine-status").textContent()).toBe("Saved");
  await expect.poll(async () => (await allStates(page)).map(({ x }) => x)).toEqual([91, 101, 111]);

  await server[Symbol.asyncDispose]();

  expect(
    editsIn(file)
      .slice(-2)
      .map((changes) => changes.map(changeId)),
  ).toEqual([[ids[0]?.id], [ids[0]?.id]]);
});

test("nodes inside paint above their parent, and clicking or the marquee selects what is painted", async () => {
  const { page } = await visit();

  await seedFamily(page);
  expect(
    await page
      .locator("[data-item]")
      .evaluateAll((nodes) =>
        nodes.map((node) => node.querySelector("input")?.getAttribute("aria-label")),
      ),
  ).toEqual(["Title of Table", "Title of Guest", "Title of Deep"]);

  const deep = await boxOf(page, "Deep");

  await page.mouse.click(deep.x + deep.width / 2, deep.y + deep.height / 2);
  expect(await itemOf(page, "Deep").getAttribute("data-selected")).toBe("true");
  expect(await itemOf(page, "Table").getAttribute("data-selected")).toBeNull();
  expect(await itemOf(page, "Guest").getAttribute("data-selected")).toBeNull();

  await page.mouse.click(900, 500);
  await marquee(page, allTitles);
  expect(await page.locator("[data-item][data-selected='true']").count()).toBe(3);
});

test("deleting a table takes its direct guests out to its parent in place, then removes the table", async () => {
  const { page, server, file } = await visit();

  await seedFamily(page);
  const ids = await allStates(page);
  const table = await boxOf(page, "Table");

  await page.mouse.click(table.x + 5, table.y + 5);
  expect(await page.locator("[data-item][data-selected='true']").count()).toBe(1);
  await page.keyboard.press("Delete");
  await expect.poll(() => page.locator("[data-item]").count()).toBe(2);
  await expect.poll(async () => (await itemState(page, "Guest")).x).toBe(60);
  expect(await itemState(page, "Guest")).toMatchObject({ x: 60, y: -110 });
  expect(await itemState(page, "Deep")).toMatchObject({ x: 70, y: -120 });
  await expect.poll(() => page.locator(".sanguine-status").textContent()).toBe("Saved");

  await server[Symbol.asyncDispose]();

  expect(lastEdit(file)).toEqual([
    { kind: "moved", id: ids[1]?.id, parent: "" },
    { kind: "deleted", id: ids[0]?.id },
  ]);
});

test("deleting a selected table and guest removes the guest before the table", async () => {
  const { page, server, file } = await visit();

  await seedPair(page);
  const ids = await Promise.all(["Table", "Guest"].map((title) => itemState(page, title)));

  await marquee(page, ["Table", "Guest"]);
  expect(await page.locator("[data-item][data-selected='true']").count()).toBe(2);
  await page.keyboard.press("Delete");
  await expect.poll(() => page.locator("[data-item]").count()).toBe(0);
  await expect.poll(() => page.locator(".sanguine-status").textContent()).toBe("Saved");

  await server[Symbol.asyncDispose]();

  expect(lastEdit(file)).toEqual([
    { kind: "deleted", id: ids[1]?.id },
    { kind: "deleted", id: ids[0]?.id },
  ]);
});

test("a drag tells an app every node inside the moved table so its lines can follow", async () => {
  const { page } = await visit();

  await seedFamily(page);
  const ids = await allStates(page);

  await dragTable(page);
  await expect
    .poll(() =>
      page.evaluate(() => {
        const event = window.dragEvents.filter(([, by]) => by !== null).at(-1);
        const [list, by] = event ?? [[], null];

        return { ids: [...list].sort(), by };
      }),
    )
    .toEqual({
      ids: ids.map(({ id }) => id).sort(),
      by: { x: 40, y: 20 },
    });
  await page.mouse.up();
  await expect.poll(() => page.evaluate(() => window.dragEvents.at(-1)?.[1] === null)).toBe(true);
});
