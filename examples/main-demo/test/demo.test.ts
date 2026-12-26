import { mkdtemp, readFile, rm } from "node:fs/promises";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { setTimeout as sleep } from "node:timers/promises";

import { openLocalServer, tell } from "@sanguine.build/server/inside";
import { expect, onTestFinished, test } from "vite-plus/test";

import { browserName } from "../../../tools/browser.ts";
import { launchBrowser } from "../../../tools/launch.ts";
import { lookMs } from "../../../packages/client/src/budget.ts";
import { page } from "../page.ts";
import { Plan } from "../plan.ts";
import { planner } from "../planner.ts";

import { weeksIn } from "./log.ts";
import { promiseOnSqlite, ways } from "./places.ts";
import { lookFor, setStage, type Tab, tabOf } from "./stage.ts";
import { playSteps, steps } from "./steps.ts";

const offline = "Kept on this device. No connection";

const asks = (week: number) =>
  `Not saved: week ${week}. This was never sent, because its page was closed. Send it now, or drop it. It can undo newer work.Send againDrop it`;

const mark = { reached: 9, next: "nothing" };

test.each(ways)("$name: the main demo gets exactly as far as its mark", async (way) => {
  expect(await playSteps(steps, await setStage(way))).toEqual(mark);
});

const onPostgres = ways.filter(({ name }) => name.endsWith("Postgres"));

test.each(onPostgres)(
  "$name: the agent leaves out a card that Ann just changed, and says so",
  async (way) => {
    const { ann, other, kill, log, printed, slowDown, isInside } = await setStage(way);

    await ann.clicks("Add 40 cards");
    expect(await lookFor(ann.status, "Saved")).toBe("Saved");
    await slowDown(2, 3);
    await ann.clicks("Move every task one week later");
    await expect.poll(isInside, { timeout: 10_000 }).toBe(true);
    await ann.sets("Choose the date", 20);

    const told = "Left out 1 card, because somebody changed it: Choose the date";
    const finished = "Planner, for you: Move every task one week later. 39 cards. Finished | Undo";

    expect(await lookFor(other.run, finished)).toBe(finished);
    await expect.poll(printed).toContain(told);
    expect(printed().split("Left out")).toHaveLength(2);
    await kill();

    const { "Choose the date": hers, ...others } = weeksIn(await log());

    expect(hers).toBe(20);
    expect(new Set(Object.values(others))).toEqual(new Set([11]));
  },
);

const askPlanner = "Move every task one week later";
const held = "Choose the date";

const weekOf = (tab: Tab, title: string) => async () => String((await tab.weeks())[title]);

const moved = (cards: number) => `Planner, for you: ${askPlanner}. ${cards} cards. Finished | Undo`;

const bothSdks = ways.filter(({ name }) => name.endsWith("SQLite"));

test.each(bothSdks)(
  "$name: an agent waits for a card that Ann types in, and moves it after she lets go",
  async (way) => {
    const { ann, other, printed } = await setStage(way);

    await ann.clicks("Add 40 cards");
    expect(await lookFor(ann.status, "Saved")).toBe("Saved");
    await ann.beginsToType(held);
    expect(await lookFor(ann.holds, held)).toBe(held);
    await other.clicks(askPlanner);
    expect(await lookFor(weekOf(other, "Thank everybody"), "11")).toBe("11");
    expect(await weekOf(other, held)(), "the card in her hand").toBe("10");
    await ann.endsWith(" soon");
    expect(await lookFor(ann.holds, "")).toBe("");
    expect(await lookFor(weekOf(other, `${held} soon`), "11")).toBe("11");
    expect(await lookFor(other.run, moved(40))).toBe(moved(40));
    expect(printed()).not.toContain("Left out");
  },
);

test.each(bothSdks)(
  "$name: an agent leaves out a card that Ann keeps in her hand, and says why",
  async (way) => {
    const { ann, other, printed } = await setStage(way);

    await ann.clicks("Add 40 cards");
    expect(await lookFor(ann.status, "Saved")).toBe("Saved");

    const before = await other.leftOf(held);

    await ann.drags(held, 40);
    expect(await lookFor(ann.holds, held)).toBe(held);
    await other.clicks(askPlanner);
    expect(await lookFor(other.run, moved(39))).toBe(moved(39));
    await expect.poll(printed).toContain(`Left out 1 card, because somebody held it: ${held}`);
    expect(await ann.leftOf(held), "she sees it move").toBe(before + 40);
    expect(await other.leftOf(held), "nobody else does yet").toBe(before);
    await ann.drops();
    expect(await lookFor(async () => String(await other.leftOf(held)), `${before + 40}`)).toBe(
      `${before + 40}`,
    );
    expect(await lookFor(ann.holds, "")).toBe("");
    expect(await weekOf(other, held)()).toBe("10");
  },
);

test("a card stays in the hand when Ann types in its title and then drags it", async () => {
  const { ann, other, printed } = await setStage(promiseOnSqlite);
  const title = `${held} soon`;

  await ann.clicks("Add 40 cards");
  expect(await lookFor(ann.status, "Saved")).toBe("Saved");
  await ann.beginsToType(held);
  await ann.types(" soon");
  expect(await lookFor(ann.holds, held)).toBe(held);
  await ann.drags(held, 40);
  await other.clicks(askPlanner);
  expect(await lookFor(other.run, moved(39)), "the card in her hand").toBe(moved(39));
  expect(await weekOf(other, title)()).toBe("10");
  await expect.poll(printed).toContain(`because somebody held it: ${title}`);
  expect(await ann.holds()).toBe(title);
  await ann.drops();
  expect(await lookFor(ann.holds, "")).toBe("");
});

test("a tab in the background gives its card back, and holds it again when Ann is back", async () => {
  const { ann, other } = await setStage(promiseOnSqlite);

  await ann.clicks("Add 40 cards");
  expect(await lookFor(ann.status, "Saved")).toBe("Saved");
  await ann.beginsToType(held);
  expect(await lookFor(ann.holds, held)).toBe(held);
  await ann.turns("hidden");
  expect(await lookFor(ann.holds, "")).toBe("");
  await other.clicks(askPlanner);
  expect(await lookFor(other.run, moved(40))).toBe(moved(40));
  await ann.turns("visible");
  expect(await lookFor(ann.holds, held), "the cursor is still in the title").toBe(held);
  await other.clicks(askPlanner);
  expect(await lookFor(weekOf(other, "Thank everybody"), "12")).toBe("12");
  expect(await weekOf(other, held)()).toBe("11");
});

const endings =
  browserName() === "chromium" ? (["dies", "freezes"] as const) : (["freezes"] as const);

test.for(endings)("a page that %s gives its card back after 4 seconds at most", async (how) => {
  const { ann, other } = await setStage(promiseOnSqlite);

  await ann.clicks("Add 40 cards");
  expect(await lookFor(ann.status, "Saved")).toBe("Saved");
  await ann.beginsToType(held);
  expect(await lookFor(ann.holds, held)).toBe(held);
  await other.clicks(askPlanner);
  expect(await lookFor(weekOf(other, "Thank everybody"), "11")).toBe("11");
  expect(await weekOf(other, held)()).toBe("10");
  await ann[how]();

  const since = performance.now();

  expect(await lookFor(weekOf(other, held), "11")).toBe("11");
  expect(performance.now() - since, "how long the agent waited").toBeLessThan(5000);
});

test("no tab takes the work of one that sleeps, and it is still on the device after that", async () => {
  const { ann, other } = await setStage(promiseOnSqlite);

  await ann.clicks("Add 40 cards");
  expect(await lookFor(ann.status, "Saved")).toBe("Saved");
  await ann.disconnects();
  await ann.sets("Choose the date", 30);
  expect(await lookFor(ann.status, offline)).toBe(offline);
  await ann.sleeps(5 * lookMs);
  await sleep(4 * lookMs);
  expect(await other.unsaved(), "while the first tab sleeps").toBe("");
  expect(await ann.status(), "after it woke up").toBe(offline);
  await ann.closes();
  expect(await lookFor(other.unsaved, asks(30))).toBe(asks(30));
});

test("what a closed page could not send stays in sight, until Ann sends or drops it", async () => {
  const { log, ann, other, open, kill, start } = await setStage(promiseOnSqlite);
  const title = "Choose the date";

  const leaves = async (tab: Tab, week: number): Promise<Tab> => {
    await kill();
    expect(await lookFor(tab.status, "No connection")).toBe("No connection");
    await tab.sets(title, week);
    expect(await lookFor(tab.status, offline)).toBe(offline);
    await tab.closes();
    await start();

    const next = await open();

    expect(await lookFor(next.unsaved, asks(week))).toBe(asks(week));

    return next;
  };

  await other.closes();
  await ann.clicks("Add 40 cards");
  expect(await lookFor(ann.status, "Saved")).toBe("Saved");

  const second = await leaves(ann, 30);

  await second.clicks("Send again");
  expect(await lookFor(second.unsaved, "")).toBe("");
  expect(await lookFor(second.status, "Saved")).toBe("Saved");

  const third = await leaves(second, 31);

  await third.clicks("Drop it");
  expect(await lookFor(third.unsaved, "")).toBe("");
  expect(await lookFor(third.status, "Saved")).toBe("Saved");
  expect((await third.weeks())[title]).toBe(30);
  await kill();
  expect(weeksIn(await log())[title]).toBe(30);
});

test("each person sees who asked the agent, who changed a card and who undid the work", async () => {
  const folder = await mkdtemp(join(tmpdir(), "sanguine-demo-"));

  onTestFinished(() => rm(folder, { recursive: true, force: true }));

  const server = await openLocalServer({
    ...{ canvases: [Plan], agents: [planner], page, port: 0 },
    people: [{ name: "Ann" }, { name: "Ben" }],
    file: join(folder, "canvas.db"),
    ...{ report: tell, note: () => {} },
  });

  onTestFinished(() => server[Symbol.asyncDispose]());

  const browser = await launchBrowser();

  onTestFinished(() => browser.close());

  const [ann = expect.fail(), ben = expect.fail()] = await Promise.all(
    server.people.map(async ({ url }) => {
      const tab = await browser.newPage();
      const actions = await tabOf(tab);

      await tab.goto(url);

      return actions;
    }),
  );

  const ask = "Move every task one week later";

  await ann.clicks("Add 40 cards");
  await ben.clicks(ask);

  const finished = (person: string) => `Planner, for ${person}: ${ask}. 40 cards. Finished | Undo`;

  expect(await lookFor(ann.run, finished("Ben"))).toBe(finished("Ben"));
  expect(await lookFor(ben.run, finished("you"))).toBe(finished("you"));
  await ann.sets("Choose the date", 20);
  expect(await lookFor(ann.status, "Saved")).toBe("Saved");
  await ben.clicks("Undo");

  const undone = (person: string, by: string) =>
    `Planner, for ${person}: ${ask}. Undone by ${by}. 39 cards are back. 1 card stays as it is:`;

  expect(await lookFor(ann.run, undone("Ben", "Ben"))).toBe(undone("Ben", "Ben"));
  expect(await lookFor(ben.run, undone("you", "you"))).toBe(undone("you", "you"));
  expect(await ann.kept()).toBe("Choose the date: week 20, by you");
  expect(await ben.kept()).toBe("Choose the date: week 20, by Ann");
});

/** As macOS comes, Tab skips buttons in WebKit, and only Option+Tab reaches them. */
const isTabForTextOnly = process.platform === "darwin" && browserName() === "webkit";

test("a person without a mouse and without a screen can do all of it", async ({ skip }) => {
  skip(isTabForTextOnly, "Tab skips buttons in WebKit on a Mac");

  const { ann } = await setStage(promiseOnSqlite);
  const ask = "Move every task one week later";
  const line = `Planner, for you: ${ask}.`;

  await ann.presses("Enter", "Add 40 cards");
  expect(await ann.focus()).toBe("Street party");
  expect(await lookFor(ann.status, "Saved")).toBe("Saved");
  await ann.presses("Space", ask);
  await expect.poll(ann.heard).toContain("Planner is at work. You can edit too.");
  expect(await ann.focus()).toBe(ask);
  await ann.presses("Enter", `Stop: ${ask}`);
  await expect.poll(ann.run).toMatch(/cards?\. Stopped by you \| Undo$/u);
  await expect.poll(ann.heard).toMatch(/cards?\. Stopped by you/u);
  expect(await ann.focus()).toContain(line);
  await ann.presses("Enter", `Undo: ${ask}`);
  await expect.poll(ann.run).toMatch(/Undone by you\./u);
  expect(await ann.focus()).toContain(line);
  expect(new Set(Object.values(await ann.weeks()))).toEqual(new Set([10]));

  await ann.presses("Enter", ask);

  const finished = `${line} 40 cards. Finished | Undo`;

  expect(await lookFor(ann.run, finished)).toBe(finished);
  expect(await ann.focus()).toBe(ask);
  await expect.poll(ann.heard).toContain("40 cards. Finished");
  await ann.sets("Choose the date", 20);
  expect(await lookFor(ann.status, "Saved")).toBe("Saved");
  await ann.presses("Space", `Undo: ${ask}`);
  await expect
    .poll(ann.heard)
    .toContain("Undone by you. 39 cards are back. 1 card stays as it is:");
  await expect.poll(ann.heard).toContain("Choose the date: week 20, by you");
  expect(await ann.heard(), "no count on the way").not.toContain("Not finished");
});

test.each(["Runs.tsx", "Unsaved.tsx", "main.tsx"])(
  "the starter has the same %s as the demo",
  async (name) => {
    const read = (example: string) =>
      readFile(new URL(`../../${example}/page/${name}`, import.meta.url), "utf8");

    expect(await read("starter")).toBe(await read("main-demo"));
  },
);

test("a step that compares nothing is not reached", async () => {
  const holds = {
    name: "it holds",
    async *play() {
      yield { what: "a fact", wanted: "1", got: "1" };
    },
  };

  const empty = { name: "it is empty", async *play() {} };

  expect(await playSteps([holds, empty], undefined)).toEqual({
    reached: 1,
    next: "step 2 compares nothing",
  });
});
