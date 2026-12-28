import {
  type Edit,
  type Found,
  RefusalReason,
  RunEnd,
  type RunRequestKind,
} from "@sanguine.build/proto/v1";
import { expect, test } from "vite-plus/test";

import { bytesOf, created, digestOf, entry, set, started, undone } from "../../core/test/words.ts";
import { settle } from "../../room/test/harness.ts";
import { patience } from "../src/budget.ts";
import type { Kept, OpenEdit, UnseenEdit } from "../src/client.ts";
import { readEnd, readHeldBack } from "../src/ends.ts";
import {
  cannotTell,
  entries,
  keyFor,
  type Line,
  madeAs,
  newDevice,
  newPage,
  newTab,
  notInLog,
  reconnected,
  refused,
  sees,
  sentOn,
  type Store,
  welcome,
} from "./harness.ts";

const log = [
  entry("S1/s", "ann", [created("one", { x: 0 })]),
  started("P1/p", "planner 2/ann", "First"),
  started("P2/p", "planner 3/ann", "Second"),
];

const editOf = (clientId: string, number: number, rest: Partial<Edit> = {}): Edit => ({
  ...{ clientId, number, changes: [], run: 0, countsIn: "history" },
  ...{ ...madeAs(clientId, number), madeIn: "history", digest: digestOf(clientId + number) },
  ...rest,
});

const asks = (clientId: string, number: number, kind: RunRequestKind): Edit => ({
  ...editOf(clientId, number, { request: { kind } }),
  digest: new Uint8Array(32).fill(clientId.charCodeAt(0) + number),
});

const undoOf = (run: number): RunRequestKind => ({ case: "undoRun", value: { run } });
const start: RunRequestKind = { case: "startRun", value: { name: "Third", plannedObjects: 0 } };
const stop: RunRequestKind = { case: "endRun", value: { run: 3, reason: RunEnd.stopped } };

const old = asks("A", 1, undoOf(2));
const later = asks("A", 2, undoOf(3));
const text = editOf("A", 3, { changes: [set("one", "x", 7)], countsIn: "" });

const kept = (
  edits: ReadonlyArray<OpenEdit>,
  unseen: ReadonlyArray<UnseenEdit> = [],
  clientId = "A",
): Kept => ({
  ...{ person: "ann", clientId, historyId: "history", nextNumber: 9, edits, unseen },
});

const greet = (to: Line, clientId = "A", history = "history"): void => {
  to.tell(welcome(log.length, clientId, history));
  to.tell(entries(0, ...log.map(bytesOf)));
};

const randoms = (line: Line) =>
  sentOn(line).map(({ random }) => Buffer.from(random).toString("hex"));

const nameOf = ({ random }: Edit) => Buffer.from(random).toString("hex");

const answers = (line: Line, { random }: Edit, outcome: Found["outcome"]) => {
  const asked = line.said.findLast(
    ({ kind }) => kind.case === "question" && kind.value.random.join() === random.join(),
  );

  if (asked?.kind.case !== "question") {
    expect.fail("the page did not ask for it");
  }

  line.tell({ case: "found", value: { editNumber: asked.kind.value.editNumber, random, outcome } });
};

const newStore = (records: Record<string, Kept> = {}): Store => ({
  records: new Map(Object.entries(records)),
  locks: new Set(),
});

async function liveWith(record: Kept) {
  const page = await newTab(newDevice(record));
  const server = await page.line(0);

  greet(server);
  await settle();

  return { ...page, server };
}

const today = { undoMeans: 1 } as const;

test("a start and an undo wait for an undo of another version, and a change and a stop do not", async () => {
  const page = await liveWith(
    kept([
      { edit: old, state: "sent" },
      { edit: later, state: "open", ...today },
      { edit: text, state: "open" },
      { edit: asks("A", 4, start), state: "open" },
      { edit: asks("A", 5, stop), state: "open" },
    ]),
  );

  expect(randoms(page.server).toSorted()).toEqual([keyFor("A/3"), keyFor("A/5")].toSorted());
  expect(page.server.said.at(-1)?.oldestOpenEdit, "they do not hold the floor").toBeGreaterThan(2);
  answers(page.server, old, notInLog);
  await settle();
  expect(sentOn(page.server)).toHaveLength(2);

  const again = await reconnected(page);

  again.tell(welcome(log.length));
  await settle();
  answers(again, old, cannotTell);
  await settle();
  expect(randoms(again)).not.toContain(nameOf(later));
  await page.client.seen(keyFor("A/1"));
  await settle();
  expect(randoms(again).slice(-2)).toEqual([keyFor("A/2"), keyFor("A/4")]);

  const [first] = sentOn(again).slice(-2);

  expect(first?.digest).toEqual(later.digest);
  expect(first?.number).toBeGreaterThanOrEqual(9);
});

test("a saved answer and the same digest and run lack the original undo id", async () => {
  const page = await liveWith(
    kept([
      { edit: old, state: "sent" },
      { edit: later, state: "open", ...today },
    ]),
  );

  answers(page.server, old, { case: "saved", value: { position: 4 } });
  await settle();
  expect(sentOn(page.server), "saved, and the entry is not there").toEqual([]);
  page.server.tell(entries(3, bytesOf(undone("A1/B", "ann", 2))));
  await settle();
  expect(sentOn(page.server)).toEqual([]);
  expect(page.device.kept?.unseen).toMatchObject([{ edit: old }, { edit: later }]);
  await page.client.seen(keyFor("A/1"));
  await sees(() => randoms(page.server), [keyFor("A/2")]);
});

test("a different entry at the reported position leaves the undo unresolved", async () => {
  const page = await newTab(
    newDevice(
      kept([
        { edit: old, state: "saved" },
        { edit: later, state: "open", ...today },
      ]),
    ),
  );

  const server = await page.line(0);

  server.tell(welcome(log.length));
  await settle();
  answers(server, old, { case: "saved", value: { position: log.length } });
  await settle();
  expect(page.device.kept?.unseen).toHaveLength(2);
  expect(sentOn(server)).toEqual([]);
  server.tell(entries(0, ...log.map(bytesOf)));
  await settle();
  expect(sentOn(server)).toEqual([]);
  server.tell(entries(3, bytesOf(undone("A1/B", "ann", 2))));
  await settle();
  expect(sentOn(server)).toEqual([]);
  await page.client.seen(keyFor("A/1"));
  await sees(() => randoms(server), [keyFor("A/2")]);
});

const withWaiter = (state: "sent" | "open") =>
  liveWith(
    kept([
      { edit: old, state: "sent" },
      { edit: later, state, ...today },
    ]),
  );

test("a saved answer behind the head does not prove an undo on a repaired canvas", async () => {
  const page = await withWaiter("open");
  answers(page.server, old, { case: "saved", value: { position: 3 } });
  await page.client.add({ kind: "changes", changes: [set("one", "x", 9)] });
  expect(sentOn(page.server).map(({ request }) => request)).toEqual([undefined]);
  expect(page.device.kept?.unseen).toMatchObject([{ edit: old }, { edit: later }]);
});

const conflict = { case: "refused", value: { reason: RefusalReason.otherContent } } as const;

for (const state of ["open", "sent"] as const) {
  test(`retry by key keeps the ${state} undo in place across restart`, async () => {
    const page = await withWaiter(state);
    const key = keyFor("A/2");
    const retry = { kind: "undo", target: 3 } as const;
    const before = structuredClone(page.device.kept ?? expect.fail());
    expect(await page.client.add(retry, key)).toBe(key);
    expect(page.device.kept).toEqual(before);
    expect(sentOn(page.server)).toEqual([]);
    await page.client.close();

    const again = await liveWith(structuredClone(page.device.kept ?? expect.fail()));
    expect(await again.client.add(retry, key)).toBe(key);
    expect(again.device.kept).toEqual(before);
    expect(again.client.picture().list).toMatchObject([
      { old: "unproven" },
      { key, state: "waiting", isHeldBack: true },
    ]);

    if (state === "sent") {
      answers(again.server, later, notInLog);
    }

    answers(again.server, old, notInLog);
    await settle();
    expect(sentOn(again.server)).toEqual([]);
    await again.client.seen(keyFor("A/1"));
    await sees(() => randoms(again.server), [key]);
    expect(sentOn(again.server)[0]?.digest).toEqual(later.digest);
  });
}

test("retry by key leaves a sent start ahead of a waiting undo", async () => {
  const first = asks("A", 4, start);

  const page = await liveWith(
    kept([
      { edit: old, state: "sent" },
      { edit: first, state: "sent" },
      { edit: later, state: "open", ...today },
    ]),
  );

  const key = keyFor("A/4");
  const before = structuredClone(page.device.kept);
  expect(await page.client.add({ kind: "start", name: "Third", plannedObjects: 0 }, key)).toBe(key);
  expect(page.device.kept).toEqual(before);
  await page.client.seen(keyFor("A/1"));
  expect(sentOn(page.server)).toEqual([]);
  answers(page.server, first, notInLog);
  await sees(() => randoms(page.server), [key, keyFor("A/2")]);
});

test("only the confirmed identity conflict ends the old undo and releases its waiter", async () => {
  const page = await liveWith(
    kept(
      [{ edit: later, state: "open", ...today }],
      [{ edit: old, historyId: "history", how: { state: "refused", reason: "not saved" } }],
    ),
  );

  expect(readEnd(page.client.picture().list[0] ?? expect.fail())).toMatchObject({
    status: "undecided",
    code: "unknown",
    canSendAgain: false,
  });
  expect(sentOn(page.server)).toEqual([]);
  answers(page.server, old, conflict);
  await sees(() => randoms(page.server), [keyFor("A/2")]);
  const item = page.client.picture().list.find(({ key }) => key === keyFor("A/1")) ?? expect.fail();
  expect(item).toMatchObject({
    old: "ended",
    state: "refused",
    reason: RefusalReason.otherContent,
  });
  expect(readEnd(item)).toMatchObject({
    status: "refused",
    canSendAgain: false,
    message: "Another edit has the same id as this undo.",
  });
  page.server.tell(entries(3, bytesOf(undone("A1/B", "ann", 2))));
  await settle();
  expect(page.device.kept?.unseen).toMatchObject([
    { edit: old, how: { state: "refused", reason: RefusalReason.otherContent } },
  ]);
});

const colliding = (number: number): Edit => ({
  ...asks("Z", number, undoOf(2)),
  random: old.random,
  madeIn: "earlier",
  madeAt: 1,
});

async function takeBoth(number: number) {
  const page = await liveWith(kept([]));

  for (const edit of [old, colliding(number)]) {
    await page.client.adopt(
      [{ edit, historyId: edit.madeIn, how: { state: "asked" } }],
      { name: edit.clientId, kept: undefined },
      "ann",
    );
  }

  const server = await page.line(1);
  greet(server);
  await settle();
  await page.client.add({ kind: "undo", target: 3 });

  return { ...page, server };
}

test("two adopted undos with indistinguishable replies stay separate and hold until resolved", async () => {
  const page = await takeBoth(1);
  const blockers = () => page.client.picture().list.filter(({ old }) => old === "unproven");
  expect(blockers()).toHaveLength(2);
  expect(page.server.said.filter(({ kind }) => kind.case === "question")).toEqual([]);

  const late = {
    case: "found",
    value: { random: old.random, editNumber: 1, outcome: conflict },
  } as const;

  page.server.tell(late);
  await settle();
  expect(blockers()).toHaveLength(2);
  await page.client.seen(blockers()[0]?.key ?? expect.fail());
  page.server.tell(late);
  await settle();
  expect(blockers()).toHaveLength(1);
  expect(page.device.kept?.unseen[0]?.edit).toEqual(colliding(1));
  expect(sentOn(page.server)).toEqual([]);
  await page.client.seen(blockers()[0]?.key ?? expect.fail());
  await sees(() => sentOn(page.server).length, 1);
});

test("a shared random id with different numbers leaves both questions answerable", async () => {
  const page = await takeBoth(7);
  expect(
    page.server.said.flatMap(({ kind }) =>
      kind.case === "question" ? [kind.value.editNumber] : [],
    ),
  ).toEqual([1, 7]);

  for (const editNumber of [7, 1]) {
    expect(sentOn(page.server)).toEqual([]);
    page.server.tell({
      case: "found",
      value: { random: old.random, editNumber, outcome: conflict },
    });
    await settle();
  }

  expect(sentOn(page.server)).toHaveLength(1);
});

test("a second adoption before the entries arrive invalidates an ambiguous question in flight", async () => {
  const page = await newTab(newDevice(kept([{ edit: old, state: "sent" }])));
  const server = await page.line(0);
  server.tell(welcome(log.length));
  await settle();
  expect(server.said.filter(({ kind }) => kind.case === "question")).toHaveLength(1);
  await page.client.adopt(
    [{ edit: colliding(1), historyId: "earlier", how: { state: "asked" } }],
    { name: "Z", kept: undefined },
    "ann",
  );
  answers(server, old, conflict);
  await settle();
  expect(page.client.picture().list.map(({ old }) => old)).toEqual(["unproven", "unproven"]);
  expect(server.said.filter(({ kind }) => kind.case === "question")).toHaveLength(1);
  const again = await liveWith(structuredClone(page.device.kept ?? expect.fail()));
  expect(new Set(again.client.picture().list.map(({ key }) => key)).size).toBe(2);
  expect(again.server.said.filter(({ kind }) => kind.case === "question")).toEqual([]);
});

test("a different undo of the same run is not the entry of the old edit", async () => {
  const page = await withWaiter("open");
  page.server.tell(entries(3, bytesOf(undone("Z1/z", "ann", 2))));
  await settle();
  expect(sentOn(page.server)).toEqual([]);
  expect(page.device.kept?.unseen).toMatchObject([{ edit: old }, { edit: later }]);
});

test("a late answer cannot consume the question for a different number", async () => {
  const page = await withWaiter("open");
  page.server.tell({
    case: "found",
    value: { random: old.random, editNumber: old.number + 1, outcome: cannotTell },
  });
  answers(page.server, old, conflict);
  await sees(() => randoms(page.server), [keyFor("A/2")]);
});

test("a late conflict and a place above the head prove nothing", async () => {
  const page = await withWaiter("open");
  page.server.tell({
    case: "found",
    value: { random: old.random, editNumber: old.number + 1, outcome: conflict },
  });
  answers(page.server, old, { case: "refused", value: { reason: RefusalReason.placeAboveHead } });
  await settle();
  expect(sentOn(page.server)).toEqual([]);
  const again = await reconnected(page);
  again.tell(welcome(log.length));
  await settle();
  answers(again, old, conflict);
  await sees(() => randoms(again), [keyFor("A/2")]);
});

test("a new owner must answer for a sent waiter even if the last one found nothing", async () => {
  const page = await withWaiter("sent");
  answers(page.server, later, notInLog);
  await settle();
  const again = await reconnected(page);
  again.tell(welcome(log.length, "N"));
  await settle();
  await page.client.seen(keyFor("A/1"));
  expect(sentOn(again)).toEqual([]);
  answers(again, later, notInLog);
  await sees(() => randoms(again), [keyFor("A/2")]);
});

test("one that was sent before is asked for first, and the next one waits for its answer", async () => {
  const page = await liveWith(
    kept([
      { edit: old, state: "sent" },
      { edit: later, state: "sent", ...today },
      { edit: asks("A", 4, start), state: "open" },
    ]),
  );

  await page.client.seen(keyFor("A/1"));
  await settle();
  expect(sentOn(page.server)).toEqual([]);
  answers(page.server, later, notInLog);
  await sees(() => randoms(page.server), [keyFor("A/2"), keyFor("A/4")]);
});

test("a restart asks only for the waiter that left, and unknown ends only that one", async () => {
  const first = await liveWith(
    kept([
      { edit: old, state: "sent" },
      { edit: later, state: "sent", ...today },
      { edit: asks("A", 4, start), state: "open" },
    ]),
  );

  answers(first.server, old, { case: "saved", value: { position: 4 } });
  await first.client.close();
  const page = await liveWith(first.device.kept ?? expect.fail());

  expect(page.server.said.filter(({ kind }) => kind.case === "question")).toHaveLength(2);
  expect(sentOn(page.server)).toEqual([]);
  await page.client.seen(keyFor("A/1"));
  expect(sentOn(page.server)).toEqual([]);
  answers(page.server, later, cannotTell);
  await sees(() => randoms(page.server), [keyFor("A/4")]);
  expect(page.device.kept?.unseen).toMatchObject([{ edit: later, how: { state: "unknown" } }]);
});

test("more than 2000 changes can pass a waiting undo", { timeout: 60_000 }, async () => {
  const page = await liveWith(
    kept([
      { edit: old, state: "sent" },
      { edit: later, state: "open", ...today },
    ]),
  );

  for (let index = 0; index < 2001; index += 1) {
    const key = await page.client.add({ kind: "changes", changes: [set("one", "x", index)] });
    const message = page.server.said.at(-1);

    if (message?.kind.case !== "edit") {
      expect.fail("the change did not go out");
    }

    const { number, request } = message.kind.value;

    expect(request).toBeUndefined();
    expect(message.oldestOpenEdit).toBe(number);
    page.server.tell(refused(number, "objectMissing"));
    await page.client.seen(key);
  }

  expect(page.device.kept?.unseen).toMatchObject([{ edit: old }, { edit: later }]);
});

test("a click waits too, stays over a reload, and the person can drop it alone", async () => {
  const device = newDevice(kept([{ edit: old, state: "sent" }]));
  const page = await newTab(device);

  greet(await page.line(0));
  await sees(() => page.client.picture().runs.length, 2);
  (await page.line(0)).cut();

  const key = await page.client.add({ kind: "undo", target: 3 });

  expect(await page.client.add({ kind: "undo", target: 3 }), "a second click").toBe(key);
  expect(device.kept?.unseen).toMatchObject([{}, { goesAfter: true, undoMeans: 1 }]);
  await page.client.close();

  const again = await newTab(newDevice(device.kept));
  const server = await again.line(0);

  greet(server);
  await settle();
  expect(sentOn(server)).toEqual([]);

  const item = again.client.picture().list.find((each) => each.key === key);

  expect(item).toMatchObject({ state: "waiting", isHeldBack: true });
  expect(item && readEnd(item)).toBeUndefined();
  expect(item && readHeldBack(item)).toMatchObject({ code: "never_sent", canSendAgain: false });
  await again.client.seen(key);
  await again.client.seen(keyFor("A/1"));
  await settle();
  expect(sentOn(server)).toEqual([]);
  expect(again.client.picture().list).toEqual([]);
});

test("nothing that waited before a restore goes by itself after it", async () => {
  const page = await liveWith(
    kept([
      { edit: old, state: "sent" },
      { edit: later, state: "open", ...today },
    ]),
  );

  page.server.cut();
  page.clock.pass(patience.longestPauseMs);

  const again = await page.line(1);

  greet(again, "B", "restored");
  await settle();
  await page.client.seen(keyFor("A/1"));
  await settle();
  expect(page.lines.flatMap(sentOn)).toEqual([]);
  expect(page.client.picture().list).toMatchObject([{ state: "left", isFromBefore: true }]);
});

test("the same run and position after a restore do not prove an earlier undo", async () => {
  const page = await liveWith(kept([{ edit: old, state: "sent" }]));

  answers(page.server, old, { case: "saved", value: { position: 4 } });
  await settle();
  const again = await reconnected(page);

  greet(again, "B", "restored");
  again.tell(entries(3, bytesOf(undone("Z9/z", "ann", 2))));
  await settle();
  expect(page.client.picture().list).toMatchObject([{ old: "unproven", isFromBefore: true }]);
  await page.client.add({ kind: "undo", target: 3 });
  expect(sentOn(again)).toEqual([]);
});

const sentIn = (clientId: string, number: number, run: number): OpenEdit => ({
  ...{ edit: asks(clientId, number, undoOf(run)), state: "sent", ...today },
});

test("a page looks at every closed tab before it sends an undo of one of them or of its own", async () => {
  const store = newStore({
    one: kept([sentIn("B", 1, 3)], [], "B"),
    two: kept([{ edit: asks("C", 1, undoOf(2)), state: "sent" }], [], "C"),
  });

  const device = newDevice(kept([{ edit: later, state: "sent", ...today }]), store);
  const page = await newPage(store, device);

  greet(await page.line(0));
  await sees(() => store.records.size, 1);
  greet(await page.line(page.lines.length - 1));
  await settle();
  expect(page.lines.flatMap(sentOn)).toEqual([]);
  expect(
    page.client.picture().list.map(({ state, isHeldBack, old: how }) => [state, isHeldBack ?? how]),
  ).toEqual(
    expect.arrayContaining([
      ["waiting", true],
      ["unknown", "unproven"],
    ]),
  );
});

test("a takeover that the device does not write leaves each undo in its own record", async () => {
  const two = kept([{ edit: asks("C", 1, undoOf(2)), state: "sent" }, sentIn("C", 2, 3)], [], "C");
  const store = newStore({ two });

  store.before = async (name, step) => {
    if (name === "own" && step === "keep" && store.locks.has("two")) {
      throw new Error("the device stops here");
    }
  };

  const page = await newPage(store);

  greet(await page.line(0), "N");
  await settle();
  expect(store.records.get("two")).toEqual(two);
  expect(page.lines.flatMap(sentOn)).toEqual([]);
  expect(page.client.picture().list).toContainEqual(expect.objectContaining({ old: "unproven" }));
});

const ended = (clientId: string): ReadonlyArray<UnseenEdit> =>
  Array.from({ length: 300 }, (_, at) => ({
    edit: editOf(clientId, at + 10, { changes: [set("one", "x", at)], countsIn: "" }),
    ...{ how: { state: "unknown" }, historyId: "history" },
  }));

async function openFull(records: Store) {
  const page = await newPage(records);
  greet(await page.line(0));
  await sees(() => page.client.picture().isClosedTabTooLarge, true);
  await settle();

  return page;
}

for (const hasOwn of [false, true]) {
  test(`overflow drops only the selected origin across reload (own collision: ${hasOwn})`, async () => {
    const full = (clientId: string, madeAt: number) =>
      kept(
        [{ edit: { ...colliding(1), clientId, madeAt }, state: "sent" }],
        [
          ...ended(clientId),
          { edit: { ...colliding(1), madeAt: 0 }, how: { state: "unknown" }, historyId: "earlier" },
        ],
        clientId,
      );

    const one = full("B", 1);
    const two = full("C", 2);

    const own = kept(
      hasOwn
        ? [
            { edit: old, state: "sent" },
            { edit: later, state: "open", ...today },
          ]
        : [{ edit: later, state: "open", ...today }],
      ended("A"),
    );

    const store = newStore({ one, two, own });

    const page = await openFull(store);

    const blockers = (tab: typeof page) =>
      tab.client.picture().list.filter(({ old }) => old === "unproven");

    const count = hasOwn ? 3 : 2;
    expect(new Set(blockers(page).map(({ key }) => key)).size).toBe(count);
    const first = blockers(page).at(-2)?.key ?? expect.fail();
    const last = blockers(page).at(-1)?.key ?? expect.fail();
    await page.client.seen(first);
    expect(store.records.get("one")).toEqual({ ...one, edits: [] });
    expect(store.records.get("two")).toEqual(two);
    expect(blockers(page)).toHaveLength(count - 1);
    expect(page.lines.flatMap(sentOn)).toEqual([]);
    await page.client.close();
    const copy = newStore(structuredClone(Object.fromEntries(store.records)));
    const again = await openFull(copy);
    expect(blockers(again)).toHaveLength(count - 1);
    expect(blockers(again).at(-1)?.key).toBe(last);

    if (hasOwn) {
      await again.client.seen(keyFor("A/1"));
      expect(copy.records.get("two")).toEqual(two);
    }

    expect(again.lines.flatMap(sentOn)).toEqual([]);
    await again.client.seen(last);
    expect(copy.records.get("two")).toEqual({ ...two, edits: [] });
    await sees(() => again.lines.flatMap(randoms), [keyFor("A/2")]);
  });
}

test("an old undo in a closed tab that does not fit holds the others, and the person can drop it", async () => {
  const full = kept([{ edit: asks("C", 1, undoOf(2)), state: "sent" }], ended("C"), "C");
  const store = newStore({ one: kept([], ended("B").slice(0, 1), "B"), two: full });
  const own = kept([{ edit: later, state: "open", ...today }], ended("A"));
  const page = await newPage(store, newDevice(own, store));
  const server = await page.line(0);

  greet(server);
  await sees(() => page.client.picture().isClosedTabTooLarge, true);
  await settle();
  expect(sentOn(server)).toEqual([]);
  expect(store.records.has("one")).toBe(false);
  expect(store.records.get("own")?.unseen).toContainEqual(ended("B")[0]);
  expect(store.records.get("two")).toEqual(full);

  const key =
    page.client.picture().list.find(({ old }) => old === "unproven")?.key ?? expect.fail();

  store.before = async (name, step) => {
    if (name === "two" && step === "keep") {
      throw new Error("no room for the drop");
    }
  };

  await expect(page.client.seen(key)).rejects.toThrow("no room for the drop");
  expect(store.records.get("two")).toEqual(full);
  expect(sentOn(server)).toEqual([]);
  store.before = async () => {};

  await page.client.seen(key);
  await sees(() => randoms(server), [keyFor("A/2")]);
  expect(store.records.get("two")).toEqual({ ...full, edits: [] });
});
