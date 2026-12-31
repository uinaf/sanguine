import { undoMeaning } from "../src/meaning.ts";
import { type Edit, type Entry, KeptReason } from "@sanguine.build/proto/v1";
import { expect, test } from "vite-plus/test";

import {
  bytesOf,
  created,
  deleted,
  ended,
  entry,
  fieldSet,
  goneLine,
  line,
  lineWith,
  moved,
  object,
  plain,
  plainFields,
  pointSet,
  set,
  started,
  undone,
  undoneWith,
} from "../../core/test/words.ts";
import { settle } from "../../room/test/harness.ts";
import { lookMs, patience } from "../src/budget.ts";
import type { Kept, Work } from "../src/client.ts";
import { readEnd } from "../src/ends.ts";
import {
  answer,
  entries,
  type Line,
  lineOf,
  listOf,
  newDevice,
  newPage,
  newTab,
  reconnected,
  refused,
  sees,
  type Store,
  welcome,
  wordsOf,
  keyFor,
  tellFound,
  cannotTell,
  madeAs,
} from "./harness.ts";

const planner = "planner 2/ann";

const log: ReadonlyArray<Entry> = [
  entry("S1/s", "ann", [
    created("one", { title: "Bread", x: 0 }),
    created("two", { title: "Cups", x: 0 }),
  ]),
  started("P1/p", planner, "Move by a week", 2),
  entry("P2/p", planner, [fieldSet("one", "x", 5, 0, "ann"), fieldSet("two", "x", 5, 0, "ann")]),
  entry("B1/b", "ben", [fieldSet("two", "x", 9, 5, planner)]),
];

const bens = undone(
  "B2/b",
  "ben",
  2,
  line("one", { x: [0, "ann"] }),
  line("two", {}, { x: "ben" }),
);

const undo: Work = { kind: "undo", target: 2 };
const stop: Work = { kind: "end", target: 2, reason: "stopped" };

function greet(to: Line, clientId = "A", history = "history", all = log): void {
  to.tell(welcome(all.length, clientId, history));
  to.tell(entries(0, ...all.map(bytesOf)));
}

async function liveWithRun(device = newDevice()) {
  const tab = await newTab(device);
  const server = await tab.line(0);

  greet(server);
  await sees(() => tab.client.picture().connection, "live");

  return { ...tab, server };
}

const runOf = ({ client }: Pick<Awaited<ReturnType<typeof liveWithRun>>, "client">) =>
  client.picture().runs.find(({ number }) => number === 2);

const stateOf = (tab: Parameters<typeof runOf>[0]) => runOf(tab)?.state.case;

const change = (endsRuns: boolean): Entry => ({
  format: 6,
  savedAt: 1000,
  writers: [],
  kind: {
    case: "accessEnded",
    value: {
      personId: "ann",
      by: "owner",
      endsRuns,
      requestId: new Uint8Array(16).fill(endsRuns ? 1 : 2),
    },
  },
});

test("a bystander follows a change of rights and removal live and from the first entry", async () => {
  const first = [...log, started("Q1/q", "artist 5/ben")];
  const all = [...first, change(false), change(true), bens];

  for (const live of [true, false]) {
    const tab = await newTab(newDevice());
    const server = await tab.line(0);
    const initial = live ? first : all;
    server.tell(welcome(initial.length, "C", "history", "cam"));
    server.tell(entries(0, ...initial.map(bytesOf)));
    await sees(() => tab.client.picture().connection, "live");

    if (live) {
      server.tell(entries(5, bytesOf(change(false))));
      await sees(() => tab.client.confirmed().position, 6);
      expect(stateOf(tab)).toBe("open");
      await tab.client.add(stop);
      server.tell(entries(6, bytesOf(change(true))));
      await sees(() => tab.client.confirmed().position, 7);
      expect(runOf(tab)?.state).toMatchObject({
        case: "ended",
        reason: "stopped",
        by: { id: "owner" },
        position: 7,
      });
      expect(runOf(tab)?.stoppedAt).toBeUndefined();
      expect(tab.client.picture().list).toMatchObject([{ state: "saved", position: 7 }]);
      server.tell(entries(7, bytesOf(bens)));
    }

    await sees(() => tab.client.confirmed().position, 8);
    expect(stateOf(tab)).toBe("undone");
    expect(tab.client.picture().runs.find((run) => run.number === 5)?.state.case).toBe("open");
    await tab.client.close();
  }
});

const keptOf = (tab: Parameters<typeof runOf>[0]) => {
  const state = runOf(tab)?.state;

  return state?.case === "undone"
    ? state.kept.map((part) => {
        const by = "writer" in part ? ` by ${part.writer?.id ?? "somebody"}` : "";
        const half = part.what === "object" ? "" : `${part.what} `;

        const what =
          part.what === "field"
            ? `${part.field} ${part.why}, is ${String(plain(part.value))}${by}`
            : `${half}${part.why}${by}`;

        const last = part.gone && plainFields(part.gone)[1]["title"];

        return `${part.object}: ${what}${last === undefined ? "" : `, was ${String(last)}`}`;
      })
    : [];
};

const recordOf = (clientId: string, rest: Partial<Kept>): Kept => ({
  ...{ person: "ann", clientId, historyId: "history", nextNumber: 9, edits: [], unseen: [] },
  ...rest,
});

const requestOf = (clientId: string, number: number, work: "undo" | "stop"): Edit => ({
  ...{
    clientId,
    number,
    digest: new Uint8Array(32).fill(number),
    changes: [],
    run: 0,
    countsIn: "",
    ...madeAs(clientId, number),
  },
  request: {
    kind:
      work === "undo"
        ? { case: "undoRun", value: { run: 2 } }
        : { case: "endRun", value: { run: 2, reason: 2 } },
  },
});

const moveOf = (clientId: string, number: number): Edit => ({
  ...{
    clientId,
    number,
    digest: new Uint8Array(32).fill(number),
    run: 0,
    countsIn: "",
    ...madeAs(clientId, number),
  },
  changes: [set("one", "x", number)],
});

const storeOf = (records: Record<string, Kept>): Store => ({
  records: new Map(Object.entries(records)),
  locks: new Set(),
});

test("an undo leaves after the change that was clicked before it, also after a lost connection", async () => {
  const tab = await liveWithRun();

  tab.server.cut();
  await tab.client.add({ kind: "changes", changes: [set("one", "x", 20)] });
  await tab.client.add(undo);
  await tab.client.add({ kind: "changes", changes: [set("one", "x", 30)] });

  const next = await reconnected(tab);

  next.tell(welcome(log.length));
  await sees(() => wordsOf(next), ["hello", "edit 1", "edit 2", "edit 3"]);
  expect(
    next.said.map(({ kind }) => kind.case === "edit" && kind.value.request?.kind.case),
  ).toEqual([false, undefined, "undoRun", undefined]);
});

test("an undo without an answer goes out again after a reload", async () => {
  const device = newDevice();
  const tab = await liveWithRun(device);

  await tab.client.add(undo);
  await tab.client.close();

  const again = await newTab(device);
  const server = await again.line(0);

  greet(server);
  await sees(() => wordsOf(server), ["hello", "edit 1"]);
  expect(listOf(again)).toEqual(["A/1 waiting"]);
});

test("an undo that waits is not saved, and the canvas stays as it is", async () => {
  const tab = await liveWithRun();

  await tab.client.add(undo);
  await settle();
  expect(listOf(tab)).toEqual(["A/1 waiting"]);
  expect(stateOf(tab)).toBe("open");
  expect(tab.shows()).toMatchObject({ one: { x: 5 }, two: { x: 9 } });
});

test("the undo of somebody else ends the one that waits here", async () => {
  const tab = await liveWithRun();

  await tab.client.add(undo);
  tab.server.tell(entries(log.length, bytesOf(bens)));
  await sees(() => listOf(tab), ["A/1 saved"]);
  expect(stateOf(tab)).toBe("undone");

  tab.server.tell(answer(1, { case: "undone", value: { position: 5 } }));
  await settle();
  expect(listOf(tab), "after the late answer").toEqual(["A/1 saved"]);
});

test("an undo that stopped the server pauses the page, also when it is done already", async () => {
  const tab = await liveWithRun();
  const { client, clock, server } = tab;

  await client.add(undo);
  server.tell(entries(log.length, bytesOf(bens)));
  await sees(() => listOf(tab), ["A/1 saved"]);
  server.tell(refused(1, "trapped"));
  await sees(() => client.picture().isPaused, true);
  await client.add({ kind: "changes", changes: [set("one", "x", 7)] });
  clock.pass(patience.trappedMs - 1);
  await settle();
  expect(wordsOf(server).filter((word) => word.startsWith("edit"))).toEqual(["edit 1"]);
  expect(listOf(tab), "after the late answer").toEqual(["A/1 saved", "A/2 waiting"]);

  const next = server.state === "open" ? server : await reconnected(tab);

  next.tell(welcome(log.length + 1));
  clock.pass(1);
  await sees(() => wordsOf(next).at(-1), "edit 2");
  expect(client.picture().isPaused).toBe(false);
});

test("the answer undone waits for the entry that it names", async () => {
  const tab = await liveWithRun();

  const place = () =>
    tab.client.picture().list.map((item) => (item.state === "saved" ? item.position : item.state));

  await tab.client.add(undo);
  tab.server.tell(answer(1, { case: "undone", value: { position: 5 } }));
  await sees(place, [undefined]);
  tab.server.tell(entries(log.length, bytesOf(bens)));
  await sees(place, [5]);
});

test("a refused undo is done when somebody else's undo is stored", async () => {
  const tab = await liveWithRun();

  await tab.client.add(undo);
  tab.server.tell(refused(1, "unavailable"));
  await sees(() => listOf(tab), ["A/1 refused"]);
  expect(stateOf(tab), "so the page can offer Stop").toBe("open");
  tab.server.tell(entries(log.length, bytesOf(bens)));
  await sees(() => listOf(tab), ["A/1 saved"]);
});

test("a second click on undo or stop adds nothing", async () => {
  const tab = await liveWithRun();
  const first = await tab.client.add(undo);

  expect(await tab.client.add(undo)).toBe(first);
  expect(await tab.client.add(stop)).toBe(await tab.client.add(stop));
  expect(listOf(tab)).toEqual(["A/1 waiting", "A/2 waiting"]);
});

test("a stop is done when the run is not open any more", async () => {
  const byAnswer = await liveWithRun();

  await byAnswer.client.add(stop);
  byAnswer.server.tell(refused(1, "runEnded"));
  await sees(() => listOf(byAnswer), ["A/1 saved"], "after the answer");

  for (const last of [ended("P3/p", planner, 2), bens]) {
    const byEntry = await liveWithRun();

    await byEntry.client.add(stop);
    byEntry.server.tell(entries(log.length, bytesOf(last)));
    await sees(() => listOf(byEntry), ["A/1 saved"], `after ${last.kind.case}`);
  }
});

test.each([
  { what: "a stop", work: stop, position: log.length + 1 },
  { what: "an undo", work: undo, position: log.length + 2 },
])("$what is done by its own entry, also when the end and the undo come together", async (one) => {
  const tab = await liveWithRun();

  await tab.client.add(one.work);
  tab.server.tell(entries(log.length, bytesOf(ended("P3/p", planner, 2)), bytesOf(bens)));
  await sees(() => listOf(tab), ["A/1 saved"]);
  expect(tab.client.picture().list).toMatchObject([{ state: "saved", position: one.position }]);
});

test("after a restore, an undo of the old history does nothing any more", async () => {
  const tab = await liveWithRun();

  await tab.client.add(undo);

  const next = await reconnected(tab);

  greet(next, "N", "restored", [...log, bens]);
  await sees(() => tab.client.picture().connection, "live");
  expect(wordsOf(next)).toEqual(["hello", "question"]);
  tellFound(next, cannotTell);
  await sees(() => listOf(tab), ["A/1 unknown"]);
  expect(tab.client.picture().list).toMatchObject([{ isFromBefore: true }]);
  await expect(tab.client.add(undo, keyFor("A/1"))).rejects.toThrow("from before the restore");
  expect(wordsOf(next)).toEqual(["hello", "question"]);
});

test("the list of an undo shows the values at its position", async () => {
  const later = entry("B3/b", "ben", [fieldSet("two", "x", 11, 9, "ben")]);
  const wanted = ["two: x changed, is 9 by ben"];
  const apart = await liveWithRun();

  apart.server.tell(entries(log.length, bytesOf(bens)));
  apart.server.tell(entries(log.length + 1, bytesOf(later)));
  await sees(() => apart.shows()["two"]?.["x"], 11);
  expect(keptOf(apart), "in two messages").toEqual(wanted);

  const together = await liveWithRun();

  together.server.tell(entries(log.length, bytesOf(bens), bytesOf(later)));
  await sees(() => together.shows()["two"]?.["x"], 11);
  expect(keptOf(together), "in one message").toEqual(wanted);

  const fresh = await newTab();

  greet(await fresh.line(0), "A", "history", [...log, bens, later]);
  await sees(() => fresh.shows()["two"]?.["x"], 11);
  expect(keptOf(fresh), "after a reload").toEqual(wanted);
});

test("the list of an undo has the last state of a deleted object", async () => {
  const tab = await liveWithRun();

  const gone = entry("B2/b", "ben", [
    deleted(object("two", { title: ["Cups", "ann"], x: [9, "ben"] })),
  ]);

  const last = undone("B3/b", "ben", 2, line("one", { x: [0, "ann"] }), goneLine("two"));

  tab.server.tell(entries(log.length, bytesOf(gone), bytesOf(last)));
  await sees(() => keptOf(tab), ["two: deleted, was Cups"]);
});

test("a kept field has the last state of an object that is deleted later", async () => {
  const tab = await liveWithRun();

  const gone = entry("B3/b", "ben", [
    deleted(object("two", { title: ["Cups", "ann"], x: [9, "ben"] })),
  ]);

  tab.server.tell(entries(log.length, bytesOf(bens)));
  await sees(() => keptOf(tab), ["two: x changed, is 9 by ben"]);
  tab.server.tell(entries(log.length + 1, bytesOf(gone)));
  await sees(() => keptOf(tab), ["two: x changed, is 9 by ben, was Cups"]);
});

const cups = (x: number, writer: string) =>
  object("two", { title: ["Cups", "ann"], x: [x, writer] });

test("the list says why each part of a run stayed, and what came back elsewhere", async () => {
  const tab = await liveWithRun();

  const more = entry("P3/p", planner, [
    deleted(cups(9, "ben")),
    created("new", { title: "Plan" }),
    created("free"),
    moved("one", { order: "90" }, {}, "ann"),
  ]);

  const later = entry("B2/b", "ben", [
    pointSet("one", 64, 0, { x: 0, y: 0 }, planner),
    fieldSet("new", "title", "Plans", "Plan", planner),
  ]);

  const last = undoneWith(
    "B3/b",
    "ben",
    2,
    [{ object: cups(0, "ann"), elsewhere: true }],
    lineWith("free", { removed: true }),
    (place) => ({
      ...line("new", {})(place),
      ...{ objectStays: KeptReason.inUse, objectWriter: place("ben") },
    }),
    (place) => ({
      ...line("one", {}, { x: { held: planner } })(place),
      ...{ place: { parentId: "", order: Uint8Array.of(128) }, placeWriter: place(planner) },
      placeStays: KeptReason.blocked,
      ...{ pointStays: KeptReason.changed, pointWriter: place("ben") },
    }),
  );

  tab.server.tell(entries(log.length, bytesOf(more), bytesOf(later), bytesOf(last)));
  await sees(
    () => keptOf(tab),
    [
      "new: inUse by ben",
      "one: place blocked by planner",
      "one: point changed by ben",
      "one: x held, is 5 by planner",
    ],
  );
  expect(runOf(tab)?.state).toMatchObject({ back: 3, elsewhere: ["two"] });
});

test("an object that an undo brought back is not gone for an older undo", async () => {
  const tab = await liveWithRun();
  const cat = "cat 6/ann";

  const news = [
    bens,
    started("C1/c", cat),
    entry("C2/c", cat, [deleted(cups(9, "ben"))]),
    undoneWith("B3/b", "ben", 6, [{ object: cups(9, "ben") }]),
  ];

  tab.server.tell(entries(log.length, ...news.slice(0, 3).map(bytesOf)));
  await sees(() => keptOf(tab), ["two: x changed, is 9 by ben, was Cups"]);
  tab.server.tell(entries(log.length + 3, ...news.slice(3).map(bytesOf)));
  await sees(() => keptOf(tab), ["two: x changed, is 9 by ben"]);
});

test("a page that reads the log again shows the runs of the canvas on the screen", async () => {
  const tab = await liveWithRun();
  const all = [...log, bens];
  const screen = () => [stateOf(tab), tab.shows()["one"]?.["x"]];

  tab.server.tell(entries(log.length, bytesOf(bens)));
  await sees(screen, ["undone", 0]);
  tab.server.tellBytes(new Uint8Array([255]));
  await sees(() => tab.client.picture().connection, "offline");

  const next = await reconnected(tab);

  next.tell(welcome(all.length));
  next.tell(entries(0, ...log.map(bytesOf)));
  await settle();
  expect(screen(), "before the undo is loaded again").toEqual(["undone", 0]);
  next.tell(entries(4, bytesOf(bens)));
  await sees(() => tab.client.picture().connection, "live");
  expect(screen()).toEqual(["undone", 0]);
});

test("an undo waits for what a closed tab sent, and not for what it never sent", async () => {
  const store = storeOf({
    one: recordOf("A", {
      edits: [
        { edit: moveOf("A", 1), state: "sent" },
        { edit: moveOf("A", 2), state: "open" },
      ],
    }),
  });

  const page = await newPage(store);
  const own = await page.line(0);

  greet(own, "N");
  await sees(() => page.client.picture().mayUndo, "saving first");
  await expect(page.client.add(undo)).rejects.toThrow("saved first");

  const other = await lineOf(page, "A");

  greet(other, "A");
  await sees(() => wordsOf(other), ["hello", "edit 1"]);
  expect(page.lines.flatMap(wordsOf), "nothing but the old edit").toEqual([
    ...["hello", "question", "hello", "edit 1"],
  ]);
  other.tell(refused(1, "unavailable"));
  await sees(() => page.client.picture().mayUndo, "yes");
  expect(listOf(page)).toEqual(["A/2 left", "A/1 refused"]);
  await page.client.add(undo);
  expect(listOf(page)).toEqual(["A/2 left", "A/1 refused", "N/1 waiting"]);
});

test("an undo waits for a tab that closed since the last look", async () => {
  const store = storeOf({});
  const page = await newPage(store);
  const server = await page.line(0);

  greet(server, "N");
  await sees(() => page.client.picture().mayUndo, "yes");
  store.records.set("one", recordOf("A", { edits: [{ edit: moveOf("A", 1), state: "sent" }] }));
  await expect(page.client.add(undo)).rejects.toThrow("saved first");
  expect(page.client.picture().mayUndo).toBe("saving first");
  expect(page.client.picture().list.map((item) => readEnd(item)?.message)).toEqual([
    "This undo did not start.",
  ]);
  expect(wordsOf(server)).toEqual(["hello"]);
});

test("an undo waits while nobody can see what a closed tab left", async () => {
  const store = storeOf({});
  const page = await newPage(store);
  const server = await page.line(0);

  greet(server, "N");
  await sees(() => page.client.picture().mayUndo, "yes");
  store.records.set("one", recordOf("A", { edits: [{ edit: moveOf("A", 1), state: "sent" }] }));
  store.isHidden = true;
  await expect(page.client.add(undo)).rejects.toThrow("nobody can see");
  expect(page.client.picture().mayUndo).toBe("no device");
  expect(wordsOf(server)).toEqual(["hello"]);
  store.isHidden = false;
  page.clock.pass(lookMs);
  await sees(() => page.client.picture().mayUndo, "saving first");
});

test("a change that is clicked after an undo stays behind it", async () => {
  const page = await newPage(storeOf({}));
  const server = await page.line(0);

  greet(server, "N");
  await sees(() => page.client.picture().mayUndo, "yes");
  await Promise.all([
    page.client.add(undo),
    page.client.add({ kind: "changes", changes: [set("one", "x", 7)] }),
  ]);
  expect(page.client.picture().list.map(({ work }) => work.kind)).toEqual(["undo", "changes"]);
});

test("a closed tab that this version cannot read does not hold back an undo", async () => {
  const store = storeOf({});

  store.unreadableOf = new Set(["ann"]);

  const page = await newPage(store);
  const server = await page.line(0);

  greet(server, "N");
  await sees(() => page.client.picture().isClosedTabUnreadable, true);
  await sees(() => page.client.picture().mayUndo, "yes");
  await page.client.add(undo);
  await sees(() => wordsOf(server), ["hello", "edit 1"]);
});

test("while the canvas loads, an undo waits for a closed tab and not for a connection", async () => {
  const store = storeOf({
    one: recordOf("A", { edits: [{ edit: moveOf("A", 1), state: "sent" }] }),
  });

  const page = await newPage(store);

  expect(page.client.picture().mayUndo).toBe("no connection");
  (await page.line(0)).tell(welcome(log.length, "N"));
  await sees(() => page.client.picture().isWelcome, true);
  expect(page.client.picture()).toMatchObject({ connection: "hello", mayUndo: "saving first" });
});

test("without a connection the page says why nobody can undo", async () => {
  const store = storeOf({
    one: recordOf("A", { edits: [{ edit: moveOf("A", 1), state: "sent" }] }),
  });

  const page = await newPage(store);
  const own = await page.line(0);

  greet(own, "N");
  await sees(() => page.client.picture().mayUndo, "saving first");
  own.cut();
  await sees(() => page.client.picture().mayUndo, "no connection");
});

test("a closed tab leaves a question about its undo, and its stop goes out", async () => {
  const store = storeOf({
    one: recordOf("A", {
      edits: [
        { edit: requestOf("A", 1, "undo"), state: "open", undoMeans: undoMeaning },
        { edit: requestOf("A", 2, "stop"), state: "open" },
      ],
    }),
  });

  const page = await newPage(store);

  greet(await page.line(0), "N");
  greet(await lineOf(page, "N"), "N");

  const other = await lineOf(page, "A");

  greet(other, "A");
  await sees(() => wordsOf(other), ["hello", "edit 2"]);
  expect(listOf(page)).toEqual(["A/1 left", "A/2 waiting"]);
});

test("requests that somebody else left in a closed tab stay there", async () => {
  const ofBob = recordOf("B", {
    person: "bob",
    edits: [
      { edit: requestOf("B", 1, "undo"), state: "sent" },
      { edit: requestOf("B", 2, "stop"), state: "open" },
    ],
  });

  const store = storeOf({ bob: ofBob });

  store.before = async (_name, step) => {
    if (step === "take") {
      store.records.set("bob", ofBob);
    }
  };

  const page = await newPage(store);

  store.records.set("bob", { ...ofBob, person: "ann" });
  greet(await page.line(0), "N");
  await sees(() => page.client.picture().mayUndo, "yes");
  await settle();
  expect(listOf(page)).toEqual([]);
  expect(page.lines).toHaveLength(1);
  expect(store.records.get("bob")).toBe(ofBob);
});

test("after somebody else signs in, an undo waits for what their closed tab sent", async () => {
  const store = storeOf({
    bob: recordOf("A", { person: "bob", edits: [{ edit: moveOf("A", 1), state: "sent" }] }),
  });

  const page = await newPage(store);
  const first = await page.line(0);

  greet(first, "N");
  await sees(() => page.client.picture().mayUndo, "yes");
  first.cut();
  page.clock.pass(patience.longestPauseMs);
  (await page.line(1)).tell(welcome(4, "N", "history", "bob"));
  (await page.line(2)).tell(welcome(4, "M", "history", "bob"));
  await sees(() => page.client.picture().connection, "live");
  expect(page.client.picture().mayUndo, "before its first look for bob").toBe("not looked");
  await expect(page.client.add(undo)).rejects.toThrow("nobody can see");

  for (let looks = 0; looks < 2; looks += 1) {
    await settle();
    page.clock.pass(lookMs);
  }

  const theirs = await lineOf(page, "A");

  theirs.tell(welcome(4, "A", "history", "bob"));
  theirs.tell(entries(0, ...log.map(bytesOf)));
  await sees(() => wordsOf(theirs), ["hello", "edit 1"]);
  expect(page.client.picture().mayUndo).toBe("saving first");
  theirs.tell(refused(1, "unavailable"));
  await sees(() => page.client.picture().mayUndo, "yes");
});

test("an agent's start is done when the page has its entry", async () => {
  const tab = await liveWithRun();

  const place = () =>
    tab.client.picture().list.map((item) => (item.state === "saved" ? item.position : item.state));

  await tab.client.add({ kind: "start", name: "Again", plannedObjects: 0 });
  tab.server.tell(answer(1, { case: "saved", value: { position: 5 } }));
  await sees(place, [undefined], "after the answer");

  const [sent] = tab.server.said.flatMap(({ kind }) => (kind.case === "edit" ? [kind.value] : []));
  const made = started("A1/x", "planner 5/ann", "Again");

  if (sent === undefined || made.kind.case !== "runStarted") {
    throw new Error("the page sent no start");
  }

  const mine = {
    ...made,
    kind: { ...made.kind, value: { ...made.kind.value, digest: sent.digest } },
  };

  tab.server.tell(entries(log.length, bytesOf(mine)));
  await sees(place, [5], "after the entry");
});

test("a click that waits behind a restore is not taken", async () => {
  const device = newDevice();
  const tab = await liveWithRun(device);
  const next = await reconnected(tab);
  const { promise, resolve } = Promise.withResolvers<void>();

  device.slow = promise;
  next.tell(welcome(log.length, "N", "restored"));
  await settle();

  const click = expect(tab.client.add(undo)).rejects.toThrow("restored after the click");

  resolve();
  await click;
  await expect(tab.client.add(stop), "while the old list is still there").rejects.toThrow(
    "restored after the click",
  );
  next.tell(entries(0, ...log.map(bytesOf)));
  await sees(() => tab.client.picture().connection, "live");
  expect(wordsOf(next)).toEqual(["hello"]);
  expect(tab.client.picture().list).toMatchObject([
    { state: "refused", reason: "not kept", isFromBefore: true },
    { state: "refused", reason: "not kept", isFromBefore: true },
  ]);
});

test("an undo of an undone run and a stop of an ended one are done at once", async () => {
  const tab = await liveWithRun();

  tab.server.tell(entries(log.length, bytesOf(bens)));
  await sees(() => stateOf(tab), "undone");

  const keys = [await tab.client.add(undo), await tab.client.add(stop)];

  expect(tab.client.picture().list).toEqual([
    { key: keys[0], work: undo, state: "saved", position: 5 },
    { key: keys[1], work: stop, state: "saved", position: 5 },
  ]);
  expect(wordsOf(tab.server)).toEqual(["hello"]);

  for (const key of keys) {
    await tab.client.seen(key);
  }

  expect(listOf(tab)).toEqual([]);
});

test("nobody can undo or stop a run that the canvas does not have", async () => {
  const tab = await liveWithRun();

  await expect(tab.client.add({ ...undo, target: 3 })).rejects.toThrow("no run 3");
  await expect(tab.client.add({ ...stop, target: 3 })).rejects.toThrow("no run 3");
  expect(listOf(tab)).toEqual([]);
});

test("an undo that was not kept is done when somebody else's undo is stored", async () => {
  const device = newDevice();
  const tab = await liveWithRun(device);

  device.isFull = true;
  await expect(tab.client.add(undo)).rejects.toThrow("did not keep");
  device.isFull = false;
  expect(tab.client.picture().list).toMatchObject([{ state: "refused", reason: "not kept" }]);

  const { asked } = device;
  const { promise, resolve } = Promise.withResolvers<void>();

  device.slow = promise;
  tab.server.tell(entries(log.length, bytesOf(bens)));
  await sees(() => device.asked, asked + 1);
  expect(tab.client.picture().list.map(({ state }) => state)).toEqual(["saved"]);
  resolve();
  await sees(() => stateOf(tab), "undone");
  expect(tab.client.picture().list.map(({ state }) => state)).toEqual(["saved"]);
});

test("an undo that was clicked again and not kept is done only once", async () => {
  const device = newDevice();
  const tab = await liveWithRun(device);
  const key = await tab.client.add(undo);

  tab.server.tell(refused(1, "runTooOld"));
  await sees(() => tab.client.picture().list.map(({ state }) => state), ["refused"]);
  device.isFull = true;
  await expect(tab.client.add(undo, key)).rejects.toThrow("did not keep");
  device.isFull = false;
  tab.server.tell(entries(log.length, bytesOf(bens)));
  await sees(() => stateOf(tab), "undone");
  expect(tab.client.picture().list).toEqual([{ key, work: undo, state: "saved", position: 5 }]);
});

test("an undo that nobody asked for here writes nothing while the page catches up", async () => {
  const device = newDevice();
  const tab = await newTab(device);
  const server = await tab.line(0);

  server.tell(welcome(log.length + 2, "A", "history"));
  await settle();

  const { asked } = device;

  server.tell(entries(0, ...log.map(bytesOf), bytesOf(bens)));
  await settle();
  expect(device.asked).toBe(asked);
});

test("the list has each run with who made it, how much it changed and how it ended", async () => {
  const tab = await liveWithRun();
  const { number, name, agent, person, plannedObjects, changedObjects } = runOf(tab) ?? {};

  expect({ number, name, agent, person, plannedObjects, changedObjects }).toEqual({
    ...{ number: 2, name: "Move by a week", agent: "planner", person: "ann" },
    ...{ plannedObjects: 2, changedObjects: 2 },
  });

  const first = runOf(tab);

  tab.server.tell(entries(log.length, bytesOf(started("P3/p", "planner 5/ann", "Again"))));
  await sees(() => tab.client.picture().runs.map((run) => run.number), [5, 2]);
  expect(runOf(tab), "a run that did not change is the same value").toBe(first);
  tab.server.tell(entries(5, bytesOf(ended("P4/p", planner, 2, "stopped"))));
  await sees(() => stateOf(tab), "ended");
  expect(runOf(tab)?.state).toMatchObject({
    reason: "stopped",
    position: 6,
    by: { id: "planner" },
  });
});

test("a run whose agent failed is on the list as failed", async () => {
  const tab = await liveWithRun();

  tab.server.tell(entries(log.length, bytesOf(ended("P3/p", planner, 2, "failed"))));
  await sees(() => stateOf(tab), "ended");
  expect(runOf(tab)?.state).toMatchObject({ reason: "failed", by: { id: "planner" } });
});

test("an agent whose own run has ended did not stop another run", async () => {
  const tab = await liveWithRun();

  tab.server.tell(entries(log.length, bytesOf(started("P3/p", "planner 5/ann", "Again"))));
  await sees(() => tab.client.picture().runs.length, 2);
  await tab.client.add({ ...stop, run: 5 });
  tab.server.tell(refused(1, "runEnded"));
  await sees(() => listOf(tab), ["A/1 refused"]);
});

test.each([
  ["names no run", { ...stop }, "ann"],
  ["names the run of an agent of somebody else", { ...stop, run: 2 }, "bob"],
] satisfies Array<[string, Work, string]>)(
  "a stop that is refused because its agent %s does not say saved",
  async (_, work, personId) => {
    const tab = await newTab(newDevice());
    const server = await tab.line(0);

    server.tell({
      case: "welcome",
      value: {
        ...{ you: { id: "planner", agent: { personId } }, clientId: "A" },
        ...{ historyId: "history", position: log.length },
        unreadUpTo: 0,
      },
    });
    server.tell(entries(0, ...log.map(bytesOf)));
    await sees(() => tab.client.picture().connection, "live");
    await tab.client.add(work);
    server.tell(refused(1, "runEnded"));
    await sees(() => listOf(tab), ["A/1 refused"]);
    expect(stateOf(tab)).toBe("open");
  },
);
