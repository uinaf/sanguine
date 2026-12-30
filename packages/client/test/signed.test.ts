import { inspect } from "node:util";

import { largestName } from "@sanguine.build/core/inside";
import { ReconnectReason, type ServerMessageKind } from "@sanguine.build/proto/v1";
import { expect, onTestFinished, test } from "vite-plus/test";

import { set } from "../../core/test/words.ts";
import { holdMs } from "../../room/src/budget.ts";
import { settle } from "../../room/test/harness.ts";
import { asking, patience } from "../src/budget.ts";
import type { Kept } from "../src/client.ts";
import { openOn } from "../src/inside.ts";
import { openPasses } from "../src/passes.ts";
import {
  answer,
  closedTabsOf,
  entries,
  type Line,
  newDevice,
  newWires,
  refused,
  sees,
  type Store,
  welcome,
  wordsOf,
} from "./harness.ts";
import { Plan, stored, Task, task } from "./plan.ts";

const passFor = (name: string): string =>
  `h.${btoa(JSON.stringify({ iat: 1000, exp: 1600, name })).replaceAll("=", "")}.s`;

const passNeeded: ServerMessageKind = {
  case: "reconnect",
  value: { reason: ReconnectReason.passNeeded },
};

const rights = (canEdit: boolean): ServerMessageKind => ({
  case: "rights",
  value: {
    ...{ canView: true, canComment: false, canSuggest: false, canEdit },
    ...{ canApprove: false, canExport: false, canAdmin: false },
  },
});

const passesOn = ({ said }: Line): Array<string> =>
  said.flatMap(({ kind }) =>
    kind.case === "hello" || kind.case === "newPass" ? [kind.value.pass] : [],
  );

const keptEdit = (clientId: string, state: "open" | "sent"): Kept => ({
  ...{ person: "ann", clientId, historyId: "history", nextNumber: 2, unseen: [] },
  edits: [
    {
      edit: {
        ...{
          clientId,
          number: 1,
          run: 0,
          countsIn: "",
          ...largestName,
          digest: new Uint8Array(32),
        },
        changes: [set("one", "week", 2)],
      },
      state,
    },
  ],
});

function greet(server: Line, clientId = "A"): void {
  server.tell(welcome(1, clientId));
  server.tell(rights(true));
  server.tell(entries(0, stored(task("one"))));
}

async function openSigned(device = newDevice(), store?: Store, placeKeptMs?: number) {
  const wires = newWires(device);
  const calls: Array<PromiseWithResolvers<string | null>> = [];
  const reports: Array<Error> = [];

  const report = (problem: Error) => {
    reports.push(problem);
  };

  const passes = openPasses({
    ...{ clock: wires.clock, random: () => 1, report },
    placeKeptMs,
    getPass: () => {
      const call = Promise.withResolvers<string | null>();

      calls.push(call);

      return call.promise;
    },
  });

  const canvas = await openOn(Plan, "plan-1", {
    ...{ ...wires.tab, passes, report },
    ...(store === undefined ? null : { closedTabs: closedTabsOf(store) }),
  });

  onTestFinished(() => canvas[Symbol.asyncDispose]());

  const gives = async (count: number, pass: string | null): Promise<void> => {
    await sees(() => calls.length, count);
    calls.at(-1)?.resolve(pass);
    await settle();
  };

  const fails = async (count: number): Promise<void> => {
    await sees(() => calls.length, count);
    calls.at(-1)?.reject(new Error("the backend is away"));
    await settle();
  };

  const after = async (ms: number): Promise<void> => {
    wires.clock.pass(ms);
    await settle();
  };

  return { ...wires, canvas, calls, reports, gives, fails, after };
}

async function liveSigned(device = newDevice(), placeKeptMs?: number) {
  const page = await openSigned(device, undefined, placeKeptMs);

  await page.gives(1, passFor("first"));

  const server = await page.line(0);

  greet(server);
  await page.canvas.loaded;

  const [first = expect.fail("there is no task")] = page.canvas.list(Task);

  return { ...page, server, first };
}

async function lostPlace() {
  const page = await liveSigned(newDevice(), 10_000);

  await page.after(300_000);
  page.server.cut();
  await page.after(2000);
  await page.fails(2);
  await page.after(1000);
  await page.fails(3);
  await page.after(2000);
  await page.fails(4);
  await page.after(3799);
  expect([page.calls.length, page.lines.length]).toEqual([4, 1]);
  await page.after(1);
  expect(page.calls, "ask again while the place still waits").toHaveLength(5);
  expect(page.lines, "no dial with the old pass").toHaveLength(1);

  return page;
}

test("a returning page asks for a fresh pass before its place runs out", async () => {
  const page = await lostPlace();

  await page.gives(5, passFor("fresh"));
  expect(passesOn(await page.line(1))).toEqual([passFor("fresh")]);
  expect(page.calls).toHaveLength(5);
});

test("a page with a place asks for a pass before trying the socket, even with a recent pass", async () => {
  const page = await liveSigned(newDevice(), 10_000);

  page.server.cut();
  await settle();
  await page.after(2000);
  expect(page.lines, "no dial during the outage").toHaveLength(1);
  await page.fails(2);
  await page.after(1000);
  await page.gives(3, passFor("back"));
  expect(passesOn(await page.line(1))).toEqual([passFor("back")]);
});

test("a page without a place to keep still uses its recent pass", async () => {
  const page = await liveSigned();

  page.server.cut();
  await settle();
  await page.after(2000);
  expect(passesOn(await page.line(1))).toEqual([passFor("first")]);
  expect(page.calls).toHaveLength(1);
});

test("even before its place runs out, the page waits for permission", async () => {
  const page = await lostPlace();

  await page.after(10_000);
  expect(page.calls).toHaveLength(5);
  await page.gives(5, null);
  await page.after(asking.longestPauseMs);
  expect(page.canvas.saveState().why).toBe("no_access");
  expect([page.calls.length, page.lines.length]).toEqual([5, 1]);
});

test("a returning page shortens only one pause", async () => {
  const page = await lostPlace();

  await page.fails(5);
  await page.after(7999);
  expect(page.calls).toHaveLength(5);
  await page.after(1);
  expect(page.calls).toHaveLength(6);
});

test("before the first welcome there is no place to get back to", async () => {
  const page = await openSigned(newDevice(), undefined, 10_000);

  await page.gives(1, passFor("first"));
  (await page.line(0)).tell(passNeeded);
  await settle();
  await page.after(2000);
  await page.fails(2);
  await page.after(1000);
  await page.fails(3);
  await page.after(2000);
  await page.fails(4);
  await page.after(3999);
  expect(page.calls).toHaveLength(4);
  await page.after(1);
  expect(page.calls).toHaveLength(5);
});

test("a page connects only with a pass, and says why it waits for one", async () => {
  const page = await openSigned(newDevice(keptEdit("A", "open")));

  expect([page.lines.length, page.canvas.saveState().why]).toEqual([0, "offline"]);
  await page.fails(1);
  expect(page.canvas.saveState()).toEqual({
    ...{
      state: "on_this_device",
      waiting: 1,
      why: "no_pass",
      hasUnreadable: false,
      isOlder: false,
    },
  });
  await page.after(asking.firstPauseMs);
  await page.gives(2, passFor("first"));

  const server = await page.line(0);

  expect(passesOn(server)).toEqual([passFor("first")]);
  greet(server);
  await sees(() => wordsOf(server), ["hello", "edit 1"]);
  expect(page.canvas.saveState().why).toBeNull();
});

test("no edit is lost or refused because a pass ended", async () => {
  const page = await liveSigned();
  const answered = page.canvas.edit(Task.update(page.first, { week: 4 }));

  await sees(() => wordsOf(page.server), ["hello", "edit 1"]);
  page.server.tell(passNeeded);
  await settle();
  await page.after(patience.longestPauseMs);
  await page.fails(2);

  const later = page.canvas.edit(Task.update(page.first, { week: 5 }));

  await sees(page.canvas.saveState, {
    ...{
      state: "on_this_device",
      waiting: 2,
      why: "no_pass",
      hasUnreadable: false,
      isOlder: false,
    },
  });
  expect(page.canvas.unsaved(), "nothing has ended").toEqual([]);
  await page.after(asking.firstPauseMs);
  await page.gives(3, passFor("second"));

  const next = await page.line(1);

  expect(passesOn(next)).toEqual([passFor("second")]);
  next.tell(welcome(1));
  await sees(() => wordsOf(next), ["hello", "edit 1", "edit 2"]);
  next.tell(answer(1, { case: "saved", value: { position: 2 } }));
  next.tell(answer(2, { case: "saved", value: { position: 3 } }));
  expect([(await answered).status, (await later).status]).toEqual(["saved", "saved"]);
});

test("passes that end one after the other cost no pause", async () => {
  const page = await liveSigned();

  for (const round of [1, 2, 3]) {
    const server = await page.line(round - 1);

    server.tell(passNeeded);
    await settle();
    expect(page.canvas.saveState().why, `after pass ${round}`).toBe("offline");
    await page.after(patience.longestPauseMs);
    await page.gives(round + 1, passFor(`pass ${round + 1}`));
    (await page.line(round)).tell(welcome(1));
    await sees(() => page.canvas.saveState().why, null);
  }

  expect(page.reports).toEqual([]);
});

test("a new pass goes out on the open connection, also when the backend was away", async () => {
  const page = await liveSigned();

  page.server.tell({ case: "passWanted", value: {} });
  await page.fails(2);
  expect(page.canvas.saveState().why, "while the old pass counts").toBeNull();
  await page.after(asking.firstPauseMs);
  await page.gives(3, passFor("second"));
  await sees(() => wordsOf(page.server), ["hello", "newPass"]);
  expect(passesOn(page.server)).toEqual([passFor("first"), passFor("second")]);
  expect([page.server.state, page.lines.length]).toEqual(["open", 1]);
});

test("a new pass that comes too late for its connection opens the next one", async () => {
  const page = await liveSigned();

  page.server.tell({ case: "passWanted", value: {} });
  await sees(() => page.calls.length, 2);
  page.server.tell(passNeeded);
  await settle();
  await page.gives(2, passFor("second"));
  await page.after(patience.longestPauseMs);
  expect(passesOn(await page.line(1))).toEqual([passFor("second")]);
  expect(wordsOf(page.server)).toEqual(["hello"]);
  expect(page.calls).toHaveLength(2);
});

test("who has no access any more is cut off at once, and keeps the work", async () => {
  const page = await liveSigned();

  void page.canvas.edit(Task.update(page.first, { week: 4 }));
  await sees(() => wordsOf(page.server), ["hello", "edit 1"]);
  page.server.tell({ case: "passWanted", value: {} });
  await page.gives(2, null);
  expect(page.server).toMatchObject({ state: "closed", returns: false });
  expect(page.canvas.saveState()).toEqual({
    ...{
      state: "on_this_device",
      waiting: 1,
      why: "no_access",
      hasUnreadable: false,
      isOlder: false,
    },
  });
  void page.canvas.edit(Task.update(page.first, { week: 5 }));
  await sees(() => page.device.kept?.edits.length, 2);
  await page.after(asking.longestPauseMs);
  expect([page.lines.length, page.calls.length]).toEqual([1, 2]);
  expect(wordsOf(page.server)).toEqual(["hello", "edit 1"]);
  expect(page.canvas.list(Task), "the canvas stays").toHaveLength(1);
});

test("who has no access any more holds nothing in the hand", async () => {
  const page = await liveSigned();
  const hold = page.canvas.hold([page.first.id]);

  page.server.tell({ case: "holdGranted", value: { grab: 1, lifeMs: holdMs } });
  await sees(() => hold.isGranted(), true);
  page.server.tell({ case: "passWanted", value: {} });
  await page.gives(2, null);
  expect(hold.isGranted()).toBe(false);
});

test("who may only look hears it, and can send again with more rights", async () => {
  const page = await liveSigned();

  page.server.tell(rights(false));
  await sees(() => page.canvas.saveState().why, "view_only");

  const answered = page.canvas.edit(Task.update(page.first, { week: 4 }));

  await sees(() => wordsOf(page.server), ["hello", "edit 1"]);
  page.server.tell(refused(1, "notAllowed"));
  expect(await answered).toMatchObject({
    ...{ status: "refused", code: "not_allowed" },
    message: "You do not have permission for this change.",
  });
  page.server.tell(rights(true));
  await sees(() => page.canvas.saveState().why, null);

  const [unsaved = expect.fail("the edit is not on the list")] = page.canvas.unsaved();

  expect(unsaved.canSendAgain).toBe(true);
  void page.canvas.sendAgain(unsaved.id);
  await sees(() => wordsOf(page.server), ["hello", "edit 1", "edit 2"]);
});

test("a pass is in no record and in no report, also when the server never takes one", async () => {
  const page = await openSigned(newDevice(keptEdit("A", "open")));

  await page.gives(1, passFor("secret"));
  (await page.line(0)).tell(passNeeded);
  await settle();
  await page.after(patience.longestPauseMs);
  await page.gives(2, passFor("secret"));
  (await page.line(1)).tell(passNeeded);
  await settle();
  expect(page.canvas.saveState().why).toBe("no_pass");
  await page.after(asking.firstPauseMs);
  await page.after(patience.longestPauseMs);
  await page.gives(3, passFor("secret"));
  (await page.line(2)).tell(passNeeded);
  await settle();
  expect(page.reports).not.toEqual([]);

  const written = inspect([page.reports, page.problems, page.device.kept, page.device.events], {
    depth: Infinity,
  });

  expect(written).toContain("the server took none");
  expect(written).not.toContain(passFor("secret"));
});

test("the work of a closed tab goes out with the same pass", async () => {
  const store: Store = { records: new Map([["old", keptEdit("B", "sent")]]), locks: new Set() };
  const page = await openSigned(newDevice(undefined, store), store);

  await page.gives(1, passFor("first"));
  greet(await page.line(0));

  const other = await page.line(1);

  expect(passesOn(other)).toEqual([passFor("first")]);
  greet(other, "B");
  await sees(() => wordsOf(other), ["hello", "edit 1"]);
  expect(page.calls).toHaveLength(1);
});

test("a closed canvas asks for no pass", async () => {
  const page = await openSigned();

  await page.fails(1);
  await page.canvas[Symbol.asyncDispose]();
  await page.after(asking.longestPauseMs);
  expect([page.calls.length, page.lines.length]).toEqual([1, 0]);
  expect(page.clock.sleeping()).toEqual([]);
});

test("a page that is about to connect stays away when the app says no access", async () => {
  const wires = newWires();
  const core = Promise.withResolvers<void>();
  const calls: Array<PromiseWithResolvers<string | null>> = [];
  let isSlow = false;

  const passes = openPasses({
    ...{ clock: wires.clock, random: () => 1, report: () => {} },
    getPass: () => {
      const call = Promise.withResolvers<string | null>();

      calls.push(call);

      return call.promise;
    },
  });

  const canvas = await openOn(Plan, "plan-1", {
    ...{ ...wires.tab, passes },
    openCore: async () => {
      await (isSlow ? core.promise : undefined);

      return wires.tab.openCore();
    },
  });

  onTestFinished(() => canvas[Symbol.asyncDispose]());
  await sees(() => calls.length, 1);
  calls[0]?.resolve(passFor("first"));

  const server = await wires.line(0);

  greet(server);
  await canvas.loaded;
  isSlow = true;
  server.tellBytes(Uint8Array.of(255));
  await settle();
  wires.clock.pass(patience.longestPauseMs);
  await settle();

  void passes.renew(passes.held() ?? expect.fail("there is no pass"));
  await sees(() => calls.length, 2);
  calls[1]?.resolve(null);
  await sees(() => canvas.saveState().why, "no_access");
  core.resolve();
  await settle();
  await settle();
  expect(wires.lines).toHaveLength(1);
});
