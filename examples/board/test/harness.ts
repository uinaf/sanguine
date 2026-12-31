import { mkdir, writeFile } from "node:fs/promises";
import { join } from "node:path";
import { DatabaseSync } from "node:sqlite";

import { startApp, type App } from "@sanguine.build/testing";
import type { BrowserContext, Page, WebSocketRoute } from "playwright";
import { array, instance, object, parse } from "valibot";
import { expect, onTestFinished } from "vite-plus/test";

import { launchBrowser } from "../../../tools/launch.ts";
import { lookFor } from "../../main-demo/test/stage.ts";
import { cardsIn, type Log, strokesIn } from "./log.ts";
import { until } from "./wait.ts";

const root = join(import.meta.dirname, "../../..");
const evidence = join(root, ".sanguine/evidence/board");
const Rows = array(object({ entry: instance(Uint8Array) }));
const cardWidth = 220;

export type Profile = {
  readonly name: string;
  readonly context: BrowserContext;
  readonly page: Page;
  readonly goOffline: () => Promise<void>;
  readonly comeOnline: () => Promise<void>;
};

export type BoardScene = {
  readonly app: App;
  readonly openProfile: (name: string) => Promise<Profile>;
  readonly note: (text: string) => void;
  readonly readLog: () => Log;
};

type Box = {
  readonly x: number;
  readonly y: number;
  readonly width: number;
  readonly height: number;
};

const slugOf = (name: string): string =>
  name
    .toLowerCase()
    .replaceAll(/[^a-z0-9]+/gu, "-")
    .replaceAll(/^-|-$/gu, "");

export function readLogFrom(folder: string): Log {
  const file = join(folder, ".sanguine", "canvas.db");
  const database = new DatabaseSync(file, { readOnly: true, timeout: 5000 });

  try {
    const rows = database.prepare("SELECT entry FROM entry ORDER BY position").all();

    return parse(Rows, rows).map(({ entry }) => entry);
  } finally {
    database.close();
  }
}

export async function withBoard(
  name: string,
  play: (scene: BoardScene) => Promise<void>,
): Promise<void> {
  const started = performance.now();
  const notes: Array<string> = [];

  const note = (text: string): void => {
    notes.push(`${String(Math.round(performance.now() - started)).padStart(6)} ms  ${text}`);
  };

  const app = await startApp(new URL("../server.ts", import.meta.url));

  onTestFinished(() => app[Symbol.asyncDispose]());

  const browser = await launchBrowser();

  onTestFinished(() => browser.close());

  const profiles = new Map<string, Profile>();
  const errors: Array<string> = [];
  const readLog = (): Log => readLogFrom(app.folder);

  const openProfile = async (profileName: string): Promise<Profile> => {
    const context = await browser.newContext({ viewport: { width: 1280, height: 800 } });

    onTestFinished(() => context.close());

    const page = await context.newPage();

    page.setDefaultTimeout(15_000);
    page.on("console", (message) => {
      if (message.type() === "error") {
        notes.push(`console error in ${profileName}: ${message.text()}`);
      }
    });
    page.on("pageerror", (error) => {
      errors.push(`page error in ${profileName}: ${error.message}`);
    });

    let cut = false;
    const sockets = new Set<WebSocketRoute>();

    await page.routeWebSocket(/.*/u, async (socket) => {
      if (cut) {
        await socket.close();

        return;
      }

      socket.connectToServer();
      sockets.add(socket);
    });

    await page.goto(app.url);
    await page.getByRole("heading", { name: "Board" }).waitFor();
    await waitSaved(page);

    const profile: Profile = {
      name: profileName,
      context,
      page,
      goOffline: async () => {
        cut = true;
        await context.setOffline(true);

        for (const socket of [...sockets]) {
          await socket.close().catch(() => {});
        }

        sockets.clear();
        await waitStatus(page, "No connection");
      },
      comeOnline: async () => {
        cut = false;
        await context.setOffline(false);
      },
    };

    profiles.set(profileName, profile);
    note(`${profileName} opened the board`);

    return profile;
  };

  let failure: unknown;

  try {
    await play({ app, openProfile, note, readLog });

    if (errors.length > 0) {
      throw new Error(errors.join("; "));
    }
  } catch (error) {
    failure = error;
  }

  try {
    const slug = slugOf(name);

    await mkdir(evidence, { recursive: true });
    await writeFile(
      join(evidence, `${slug}-steps.txt`),
      `${notes.join("\n")}${failure === undefined ? "" : `\nfailed: ${String(failure)}`}\n`,
    );

    const problems: Array<unknown> = [];

    for (const profile of profiles.values()) {
      try {
        await profile.page.screenshot({
          path: join(evidence, `${slug}-${profile.name}.png`),
          timeout: 5000,
        });
      } catch (error) {
        problems.push(error);
      }
    }

    if (problems.length > 0 && failure === undefined) {
      failure = new Error(`The evidence could not be written: ${problems.join("; ")}`);
    }
  } catch (error) {
    failure ??= error;
  }

  if (failure !== undefined) {
    throw Error.isError(failure) ? failure : new Error(String(failure));
  }
}

export async function saveShot(page: Page, name: string): Promise<void> {
  await mkdir(evidence, { recursive: true });
  await page.screenshot({ path: join(evidence, `${name}.png`) });
}

export const statusOf = async (page: Page): Promise<string> =>
  (await page.getByRole("status", { name: "Save state" }).textContent()) ?? "";

export async function waitStatus(page: Page, wanted: string, exact = false): Promise<void> {
  const seen = await lookFor(async () => {
    const status = await statusOf(page);

    return (exact ? status === wanted : status.includes(wanted)) ? wanted : status;
  }, wanted);

  expect(seen, `the page to say "${wanted}"`).toBe(wanted);
}

export const waitSaved = (page: Page): Promise<void> => waitStatus(page, "Saved", true);

export const card = (page: Page, title: string) =>
  page.getByRole("article", { name: title, exact: true });

export const titleBox = (page: Page, title: string) =>
  page.getByRole("textbox", { name: `Title of ${title}`, exact: true });

export async function titles(page: Page): Promise<Array<string>> {
  const inputs = page.getByRole("textbox", { name: /^Title of /u });
  const found: Array<string> = [];

  for (let at = 0; at < (await inputs.count()); at += 1) {
    found.push(await inputs.nth(at).inputValue());
  }

  return found;
}

export async function cardBoxes(page: Page): Promise<Record<string, Box>> {
  const boxes: Record<string, Box> = {};

  for (const title of await titles(page)) {
    const box = await card(page, title).boundingBox();

    if (box !== null) {
      boxes[title] = box;
    }
  }

  return boxes;
}

export async function addCard(page: Page): Promise<void> {
  const count = page.getByRole("textbox", { name: /^Title of /u });

  const before = await count.count();

  await page.getByRole("button", { name: "Add card", exact: true }).click();
  await until(
    () => count.count(),
    (now) => now === before + 1,
    "a new card",
  );
}

export async function editTitle(page: Page, from: string, to: string): Promise<void> {
  const input = titleBox(page, from);

  await input.click();
  await page.keyboard.press("ControlOrMeta+A");
  await input.fill(to);
  await input.press("Enter");
  await card(page, to).waitFor();
  await waitSaved(page);
}

export async function focusTitle(page: Page, title: string): Promise<void> {
  await titleBox(page, title).focus();
  await card(page, title).getByText("Agents wait").waitFor();
}

export async function releaseHold(page: Page): Promise<void> {
  await page.keyboard.press("Tab");
  await until(
    () => page.getByText("Agents wait").count(),
    (count) => count === 0,
    "the hold to end",
  );
}

const inside = (box: Box, x: number, y: number): boolean =>
  x >= box.x && x <= box.x + box.width && y >= box.y && y <= box.y + box.height;

async function overlayBoxes(page: Page): Promise<Array<Box>> {
  const boxes: Array<Box> = [];

  for (const name of ["Drawing tools", "History and zoom"]) {
    const locator = page.getByRole("group", { name });

    if ((await locator.count()) > 0) {
      const box = await locator.first().boundingBox();

      if (box !== null) {
        boxes.push(box);
      }
    }
  }

  return boxes;
}

async function grabPoint(page: Page, title: string): Promise<{ x: number; y: number }> {
  const box = await card(page, title).boundingBox();
  const input = await titleBox(page, title).boundingBox();

  if (box === null || input === null) {
    throw new Error(`the card "${title}" is not visible`);
  }

  const blockers = await overlayBoxes(page);

  const candidates = [
    { x: box.x + box.width / 2, y: box.y + box.height - 14 },
    { x: box.x + box.width / 2, y: box.y + box.height / 2 },
    { x: box.x + box.width - 16, y: box.y + box.height / 2 },
    { x: box.x + 16, y: box.y + box.height / 2 },
    { x: box.x + box.width / 2, y: box.y + 14 },
  ];

  for (const point of candidates) {
    const overInput =
      point.x >= input.x &&
      point.x <= input.x + input.width &&
      point.y >= input.y &&
      point.y <= input.y + input.height;

    if (!overInput && !blockers.some((each) => inside(each, point.x, point.y))) {
      return point;
    }
  }

  throw new Error(`there is no free place on the card "${title}" to grab`);
}

export async function dragByPixels(
  page: Page,
  title: string,
  dx: number,
  dy: number,
): Promise<void> {
  const start = await grabPoint(page, title);

  await page.mouse.move(start.x, start.y);
  await page.mouse.down();
  await page.mouse.move(start.x + dx, start.y + dy, { steps: 8 });
  await page.mouse.up();
}

export async function moveCardTo(
  page: Page,
  title: string,
  target: { readonly x: number; readonly y: number },
): Promise<void> {
  for (let attempt = 0; attempt < 4; attempt += 1) {
    const box = await card(page, title).boundingBox();

    if (box === null) {
      throw new Error(`the card "${title}" is not visible`);
    }

    const dx = target.x - box.x;
    const dy = target.y - box.y;

    if (Math.abs(dx) < 0.75 && Math.abs(dy) < 0.75) {
      return;
    }

    await dragByPixels(page, title, dx, dy);
    await waitSaved(page);
  }

  throw new Error(`the card "${title}" did not reach ${target.x} ${target.y}`);
}

export async function deleteCard(page: Page, title: string): Promise<void> {
  const point = await grabPoint(page, title);

  await page.mouse.click(point.x, point.y);
  await page.keyboard.press("Delete");
  await card(page, title).waitFor({ state: "detached" });
  await waitSaved(page);
}

export async function drawStroke(page: Page): Promise<void> {
  await page.getByRole("button", { name: "Pen", exact: true }).click();

  const svg = page.getByRole("group", { name: "Board" });
  const box = await svg.boundingBox();

  if (box === null) {
    throw new Error("the board is not visible");
  }

  const blockers: Array<Box> = await overlayBoxes(page);

  for (const article of await page.getByRole("article").all()) {
    const place = await article.boundingBox();

    if (place !== null) {
      blockers.push(place);
    }
  }

  const free = (x: number, y: number): boolean =>
    x > box.x + 12 &&
    x < box.x + box.width - 12 &&
    y > box.y + 12 &&
    y < box.y + box.height - 12 &&
    !blockers.some((each) => inside(each, x, y));

  for (let fy = 0.85; fy >= 0.15; fy -= 0.05) {
    for (let fx = 0.2; fx <= 0.8; fx += 0.05) {
      const start = { x: box.x + box.width * fx, y: box.y + box.height * fy };
      const end = { x: start.x + 64, y: start.y - 22 };

      if (free(start.x, start.y) && free(end.x, end.y)) {
        await page.mouse.move(start.x, start.y);
        await page.mouse.down();
        await page.mouse.move(end.x, end.y, { steps: 6 });
        await page.mouse.up();
        await until(
          () => page.getByRole("button", { name: /^Stroke \d+, /u }).count(),
          (count) => count > 0,
          "the line to appear",
        );
        await waitSaved(page);

        return;
      }
    }
  }

  throw new Error("there is no free place on the board to draw");
}

export async function strokeMarks(
  page: Page,
): Promise<Array<{ label: string; transform: string; d: string }>> {
  return page.getByRole("button", { name: /^Stroke \d+, /u }).evaluateAll((groups) =>
    groups.map((group) => ({
      label: group.getAttribute("aria-label") ?? "",
      transform: group.getAttribute("transform") ?? "",
      d: group.querySelector("[data-ink]")?.getAttribute("d") ?? "",
    })),
  );
}

async function relativePlaces(page: Page): Promise<Record<string, { x: number; y: number }>> {
  const boxes = await cardBoxes(page);
  const titlesInOrder = Object.keys(boxes).toSorted();
  const first = boxes[titlesInOrder[0] ?? ""];

  if (first === undefined) {
    return {};
  }

  const scale = first.width / cardWidth;

  return Object.fromEntries(
    titlesInOrder.map((title) => {
      const box = boxes[title];

      return [title, { x: (box.x - first.x) / scale, y: (box.y - first.y) / scale }];
    }),
  );
}

export async function verifyPagesAgree(one: Page, other: Page): Promise<void> {
  expect((await titles(one)).toSorted(), "card titles").toEqual((await titles(other)).toSorted());

  const mine = await relativePlaces(one);
  const theirs = await relativePlaces(other);

  for (const [title, place] of Object.entries(mine)) {
    const otherPlace = theirs[title];

    expect(otherPlace, `the card "${title}" on the other page`).toBeDefined();
    expect(Math.abs(otherPlace.x - place.x), `x of ${title}`).toBeLessThan(2);
    expect(Math.abs(otherPlace.y - place.y), `y of ${title}`).toBeLessThan(2);
  }

  const marks = await strokeMarks(one);
  const otherMarks = await strokeMarks(other);

  expect(marks.length, "strokes").toBe(otherMarks.length);

  for (const [index, mark] of marks.entries()) {
    const otherMark = otherMarks[index];

    expect(otherMark.d, `ink of stroke ${index + 1}`).toBe(mark.d);
    expect(otherMark.transform, `place of stroke ${index + 1}`).toBe(mark.transform);
  }
}

export async function waitPagesAgree(one: Page, other: Page, timeoutMs = 15_000): Promise<void> {
  await until(
    async () => {
      try {
        await verifyPagesAgree(one, other);

        return "";
      } catch (error) {
        return Error.isError(error) ? error.message : String(error);
      }
    },
    (problem) => problem === "",
    "the pages to agree",
    timeoutMs,
  );
  await verifyPagesAgree(one, other);
}

export async function verifyPageMatchesLog(page: Page, log: Log): Promise<void> {
  const cards = cardsIn(log);
  const shown = (await titles(page)).toSorted();

  expect(shown, "the card titles on the page").toEqual(cards.map(({ title }) => title).toSorted());

  if (cards.length > 0) {
    const first = cards[0];
    const firstBox = await card(page, first.title).boundingBox();

    if (firstBox === null) {
      throw new Error(`the card "${first.title}" is not visible`);
    }

    const scale = firstBox.width / first.width;

    for (const each of cards) {
      const box = await card(page, each.title).boundingBox();

      if (box === null) {
        throw new Error(`the card "${each.title}" is not visible`);
      }

      expect(Math.abs(box.width - each.width * scale), `width of ${each.title}`).toBeLessThan(2);
      expect(Math.abs(box.height - each.height * scale), `height of ${each.title}`).toBeLessThan(2);
      expect(
        Math.abs(box.x - (firstBox.x + (each.x - first.x) * scale)),
        `x of ${each.title}`,
      ).toBeLessThan(2);
      expect(
        Math.abs(box.y - (firstBox.y + (each.y - first.y) * scale)),
        `y of ${each.title}`,
      ).toBeLessThan(2);
    }
  }

  const strokes = strokesIn(log);
  const marks = await strokeMarks(page);

  expect(marks.length, "the strokes on the page").toBe(strokes.length);

  for (const [index, stroke] of strokes.entries()) {
    const mark = marks[index];

    expect(mark.d, `the ink of stroke ${index + 1}`).toBe(stroke.ink.d);

    const move = /translate\(([-\d.]+)[ ,]+([-\d.]+)\)/u.exec(mark.transform);

    expect(move, `the place of stroke ${index + 1}`).not.toBeNull();
    expect(Math.abs(Number(move?.[1]) - stroke.ink.x), `x of stroke ${index + 1}`).toBeLessThan(
      0.01,
    );
    expect(Math.abs(Number(move?.[2]) - stroke.ink.y), `y of stroke ${index + 1}`).toBeLessThan(
      0.01,
    );
  }
}

export const runItem = (page: Page) =>
  page.getByRole("list", { name: "Agent runs" }).getByRole("listitem").first();

export async function waitRunFinished(page: Page, timeoutMs = 30_000): Promise<string> {
  const text = await until(
    () => runItem(page).textContent(),
    (words) => words !== null && /Finished|Failed|Stopped/u.test(words),
    "the agent to end",
    timeoutMs,
  );

  expect(text, "the run line").toContain("Finished");

  return text ?? "";
}
