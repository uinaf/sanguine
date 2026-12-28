import { setTimeout as sleep } from "node:timers/promises";

import { expect, test } from "vite-plus/test";

import { lookMs } from "../../../packages/client/src/budget.ts";

import { undosIn, weeksIn } from "./log.ts";
import { promiseOnSqlite } from "./places.ts";
import { lookFor, setStage, type Tab } from "./stage.ts";
import { askPlanner, moved, offline, weekOf } from "./words.ts";

const lost = "This change is only on this page. It is lost if you close or reload the page.";

const asks = (week: number) =>
  `Not saved: week ${week} for "Choose the date". This was never sent, because its page was closed. Send it now, or drop it. It can undo newer work. | Send again | Drop it`;

const heldUp = "Another tab of this page holds up this browser. Close it, or open it again";

const notKept = (week: number) =>
  `Not saved: week ${week} for "Choose the date". This device could not keep the change. Send it again before you close the page. ${lost} | Send again | Drop it`;

test("a tab beside one that is frozen shows everything, takes no edit and says why", async () => {
  const { log, ann, other, open, kill } = await setStage(promiseOnSqlite);

  await ann.clicks("Add 40 cards");
  expect(await lookFor(ann.status, "Saved")).toBe("Saved");
  await other.sets("Choose the date", 20);
  expect(await lookFor(other.status, "Saved")).toBe("Saved");
  await ann.freezes(25_000);
  await other.sets("Choose the date", 30);
  expect(await lookFor(other.unsaved, notKept(30))).toBe(notKept(30));
  expect(await lookFor(other.status, heldUp)).toBe(heldUp);
  expect((await other.weeks())["Choose the date"]).toBe(20);

  const late = await open();

  expect((await late.weeks())["Choose the date"], "in a new tab").toBe(20);
  expect(await lookFor(late.status, heldUp), "before any edit").toBe(heldUp);
  await late.sets("Choose the date", 31);
  expect(await lookFor(late.unsaved, notKept(31))).toBe(notKept(31));
  expect(await lookFor(late.status, heldUp)).toBe(heldUp);
  await late.closes();

  const onDevice = other.editsOnDevice();

  await sleep(3000);
  expect(await other.status(), "after more tries").toBe(heldUp);
  await ann.closes();
  expect(await onDevice, "what went in after all").toBe(0);
  expect(await lookFor(other.status, "Changes to review"), "once the frozen tab is gone").toBe(
    "Changes to review",
  );
  await other.clicks("Send again");
  expect(await lookFor(other.unsaved, "")).toBe("");
  expect(await lookFor(other.status, "Saved")).toBe("Saved");
  await kill();
  expect(weeksIn(await log())["Choose the date"]).toBe(30);
});

test("a page that is loaded again beside a frozen one opens, and has its edits back later", async () => {
  const { ann, other, kill, start } = await setStage(promiseOnSqlite);

  await ann.clicks("Add 40 cards");
  expect(await lookFor(ann.status, "Saved")).toBe("Saved");
  await kill();
  expect(await lookFor(other.status, "No connection")).toBe("No connection");
  await other.sets("Choose the date", 30);
  expect(await lookFor(other.status, offline)).toBe(offline);
  await ann.freezes(15_000);
  await start();
  await other.reloads();
  expect(await lookFor(weekOf(other, "Choose the date"), "10")).toBe("10");
  expect(await other.unsaved(), "while it cannot read them").toBe("");
  expect(await lookFor(other.status, heldUp)).toBe(heldUp);
  await ann.closes();
  expect(await lookFor(other.unsaved, asks(30))).toBe(asks(30));
});

const noUndo =
  "No undo now. Another tab holds up this browser, so this page cannot see what a closed tab left. Close that tab. Then try again.";

test("an undo never passes an edit of a closed tab that a frozen one hides", async () => {
  const { log, ann, other, open, kill } = await setStage(promiseOnSqlite);

  await ann.clicks("Add 40 cards");
  expect(await lookFor(ann.status, "Saved")).toBe("Saved");
  await ann.clicks(askPlanner);

  const next = await open();

  expect(await lookFor(next.run, moved(40))).toBe(moved(40));
  other.losesItsVoice();
  await other.sets("Choose the date", 30);
  await expect.poll(other.sentOnDevice).toBe(1);
  await next.stopsBeforeDevice();
  await ann.freezes(15_000);
  await other.closes();
  await next.clicks("Undo");

  const didNotStart = `Not saved: the undo of "Move every task one week later" (run 2). This undo did not start. Try it again in a moment. ${lost} | Send again | Drop it`;

  await expect
    .poll(async () => (await next.isStopped()) || (await next.unsaved()) === didNotStart, {
      timeout: 15_000,
    })
    .toBe(true);

  const hidden = `${moved(40).replace(" | Undo", "")} | ${noUndo}`;

  expect(await lookFor(next.run, hidden)).toBe(hidden);
  await ann.closes();
  await next.waitsForDevice();
  await next.goesOn();
  await expect
    .poll(async () => (await next.weeks())["Choose the date"], { timeout: 15_000 })
    .toBe(30);
  expect(await lookFor(next.run, moved(40)), "once the edit is there").toBe(moved(40));
  expect(await next.unsaved()).toBe(didNotStart);
  await next.clicks("Send again");
  await expect.poll(next.run).toMatch(/Undone by you\./u);
  await kill();
  expect(undosIn(await log())).toBe("1 undo, then nothing");
  expect(weeksIn(await log())["Choose the date"]).toBe(30);
});

test("an edit counts as kept only once a slow device has it, and it is there once", async () => {
  const { log, ann, other, open, kill, start } = await setStage(promiseOnSqlite);

  await other.closes();
  await ann.clicks("Add 40 cards");
  expect(await lookFor(ann.status, "Saved")).toBe("Saved");
  await kill();
  expect(await lookFor(ann.status, "No connection")).toBe("No connection");
  await ann.slowsDevice(6000);

  const since = performance.now();

  await ann.sets("Choose the date", 30);
  expect(await lookFor(ann.status, offline)).toBe(offline);
  expect(performance.now() - since, "until it says that the device has it").toBeGreaterThan(6000);
  expect(await ann.unsaved()).toBe("");
  await ann.closes();
  await start();

  const next = await open();

  expect(await lookFor(next.unsaved, asks(30))).toBe(asks(30));
  await next.clicks("Send again");
  expect(await lookFor(next.unsaved, "")).toBe("");
  expect(await lookFor(next.status, "Saved")).toBe("Saved");
  await kill();
  expect(weeksIn(await log())["Choose the date"]).toBe(30);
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
