import { type Edit, RefusalReason } from "@sanguine.build/proto/v1";
import { expect, test } from "vite-plus/test";

import { bytesOf, created, digestOf, entry, set, started, undone } from "../../core/test/words.ts";
import { settle } from "../../room/test/harness.ts";
import type { Kept, OpenEdit, UnseenEdit } from "../src/client.ts";
import { readEnd } from "../src/ends.ts";
import {
  cannotTell,
  entries,
  type Line,
  madeAs,
  newDevice,
  newPage,
  newTab,
  notInLog,
  reconnected,
  sees,
  sentOn,
  type Store,
  tellFound,
  welcome,
} from "./harness.ts";

const planner = "planner 2/ann";

const log = [
  entry("S1/s", "ann", [created("one", { x: 0 })]),
  started("P1/p", planner, "Move by a week"),
];

const editOf = (number: number, rest: Partial<Edit> = {}): Edit => ({
  ...{ clientId: "A", number, changes: [], run: 0, countsIn: "history" },
  ...{ ...madeAs("A", number), madeIn: "history", digest: digestOf(String(number)) },
  ...rest,
});

const undo = editOf(1, { request: { kind: { case: "undoRun", value: { run: 2 } } } });
const text = editOf(2, { changes: [set("one", "x", 7)], countsIn: "" });

const kept = (edits: ReadonlyArray<OpenEdit>, unseen: ReadonlyArray<UnseenEdit> = []): Kept => ({
  ...{ person: "ann", clientId: "A", historyId: "history", nextNumber: 3, edits, unseen },
});

const unproven = { state: "unknown", old: "unproven" };

async function liveWith(edits: ReadonlyArray<OpenEdit>) {
  const page = await newTab(newDevice(kept(edits)));
  const server = await page.line(0);

  greet(server);
  await sees(() => asked(server).length, 1);

  return { ...page, server };
}

const greet = (to: Line, clientId = "A"): void => {
  to.tell(welcome(log.length, clientId));
  to.tell(entries(0, ...log.map(bytesOf)));
};

const asked = ({ said }: Line) =>
  said.flatMap(({ kind }) => (kind.case === "question" ? [kind.value] : []));

const digests = (line: Line) => sentOn(line).map(({ digest }) => digest);

const newStore = (records: Record<string, Kept> = {}): Store => ({
  records: new Map(Object.entries(records)),
  locks: new Set(),
});

const ends: ReadonlyArray<[string, Kept]> = [
  ["never sent", kept([{ edit: undo, state: "open" }])],
  ["sent", kept([{ edit: undo, state: "sent" }])],
  [
    "never sent, with the mark before this one",
    kept([{ edit: undo, state: "open", undoMeans: 1 }]),
  ],
  ["sent, with the mark before this one", kept([{ edit: undo, state: "sent", undoMeans: 1 }])],
  ["of a later version", kept([{ edit: undo, state: "sent", undoMeans: 3 }])],
  [
    "left, with the mark before this one",
    kept([], [{ edit: undo, how: { state: "left" }, historyId: "history", undoMeans: 1 }]),
  ],
  [
    "waiting behind another undo, with the mark before this one",
    kept(
      [],
      [
        {
          ...{ edit: undo, how: { state: "left" }, historyId: "history" },
          ...{ goesAfter: true, undoMeans: 1 },
        },
      ],
    ),
  ],
  ["left", kept([], [{ edit: undo, how: { state: "left" }, historyId: "history" }])],
  [
    "not in the log before",
    kept(
      [],
      [{ edit: undo, how: { state: "refused", reason: "not saved" }, historyId: "history" }],
    ),
  ],
];

test.each(ends)(
  "an undo of another version that was %s is asked for and never sent",
  async (_, record) => {
    const device = newDevice(record);
    const page = await newPage(newStore(), device);
    const server = await page.line(0);

    greet(server);
    await sees(() => asked(server).length, 1);
    expect(asked(server)).toMatchObject([
      { digest: undo.digest, random: undo.random, madeIn: "history" },
    ]);
    tellFound(server, notInLog);
    await settle();
    expect(page.client.picture().list).toMatchObject([unproven]);

    const [item] = page.client.picture().list;

    await expect(page.client.add(item?.work ?? expect.fail(), item?.key)).rejects.toThrow(
      "version",
    );
    await settle();
    expect(sentOn(server)).toEqual([]);
    expect(page.client.picture().list).toMatchObject([unproven]);
  },
);

test("newer changes go past an undo of another version", async () => {
  const { server } = await liveWith([
    { edit: undo, state: "sent" },
    { edit: text, state: "open" },
  ]);

  await sees(() => digests(server), [text.digest]);
});

test("an undo of another version stays unresolved when nobody can tell any more", async () => {
  const page = await liveWith([{ edit: undo, state: "sent" }]);

  tellFound(page.server, cannotTell);
  await sees(() => page.device.kept?.unseen[0]?.isUnknown, true);
  expect(page.device.kept?.unseen).toMatchObject([{ edit: undo, how: { state: "asked" } }]);

  const again = await reconnected(page);

  again.tell(welcome(log.length));
  await settle();
  expect(asked(again)).toEqual([]);
  expect(sentOn(again)).toEqual([]);
  expect(page.client.picture().list).toMatchObject([unproven]);
});

test("a saved position and undo entry without the original id leave the question open", async () => {
  const page = await liveWith([{ edit: undo, state: "sent" }]);

  tellFound(page.server, { case: "saved", value: { position: 3 } });
  await settle();
  expect(page.device.kept?.unseen).toHaveLength(1);
  expect(page.client.picture().list).toMatchObject([unproven]);

  const done = undone("A1/1", "ann", 2);

  page.server.tell(entries(2, bytesOf(done)));
  await settle();
  expect(page.client.picture().list).toMatchObject([unproven]);
  expect(page.device.kept?.unseen).toMatchObject([{ edit: undo }]);
});

for (const historyId of ["history", "earlier"]) {
  test(`an older undo keeps the missing run refusal from ${historyId}`, async () => {
    const how = { state: "refused", reason: RefusalReason.runMissing } as const;
    const page = await newTab(newDevice(kept([], [{ edit: undo, how, historyId }])));
    const server = await page.line(0);
    greet(server);
    await settle();
    const item = page.client.picture().list[0] ?? expect.fail();
    expect(readEnd(item)).toMatchObject({
      status: "refused",
      code: "missing",
      message: "This page does not know that run.",
      canSendAgain: false,
    });
    expect(sentOn(server)).toEqual([]);
  });
}

test("what a server had said about an undo of another version stays, without another try", async () => {
  const unseen = [
    {
      edit: undo,
      how: { state: "refused", reason: RefusalReason.fieldsOnly },
      historyId: "history",
    },
    { edit: { ...undo, ...madeAs("A", 5) }, how: { state: "unknown" }, historyId: "history" },
  ] as const;

  const page = await newTab(newDevice(kept([], unseen)));
  const server = await page.line(0);

  greet(server);
  await settle();
  expect(sentOn(server)).toEqual([]);

  const { list } = page.client.picture();

  expect(list.map(({ state, old }) => [state, old])).toEqual([
    ["refused", "ended"],
    ["unknown", "ended"],
  ]);
  expect(list.map((item) => readEnd(item)?.canSendAgain)).toEqual([false, false]);
  expect(readEnd(list[0] ?? expect.fail())?.message).toContain("cannot undo this run as a whole");
  server.tell(entries(2, bytesOf(undone("A1/1", "ann", 2))));
  await settle();
  expect(page.device.kept?.unseen).toEqual(unseen);
});

test("nobody sends the undo of another version that a closed tab had sent", async () => {
  const store = newStore({ one: kept([{ edit: undo, state: "sent" }]) });
  const page = await newPage(store);

  greet(await page.line(0), "N");
  await sees(() => page.client.picture().list.map(({ old }) => old), ["unproven"]);
  await settle();
  expect(page.lines.flatMap(sentOn)).toEqual([]);
  expect(store.records.get("own")?.unseen).toMatchObject([{ edit: undo, how: { state: "asked" } }]);
  expect(store.records.has("one")).toBe(false);
});

for (const state of ["open", "sent"] as const) {
  test(`nobody sends the ${state} undo with the mark before this one from a closed tab`, async () => {
    const store = newStore({ one: kept([{ edit: undo, state, undoMeans: 1 }]) });
    const page = await newPage(store);

    greet(await page.line(0), "N");
    await sees(() => page.client.picture().list.map(({ old }) => old), ["unproven"]);

    const server = await page.line(1);

    greet(server, "N");
    await sees(() => asked(server).length, 1);
    tellFound(server, notInLog);
    await settle();

    const [item] = page.client.picture().list;

    await expect(page.client.add(item?.work ?? expect.fail(), item?.key)).rejects.toThrow(
      "version",
    );
    await settle();
    expect(page.lines.flatMap(sentOn)).toEqual([]);
    expect(store.records.get("own")?.unseen).toMatchObject([
      { edit: undo, how: { state: "asked" }, undoMeans: 1 },
    ]);
    expect(store.records.has("one")).toBe(false);
  });
}

test("an undo of this version goes out again after a reload, under a new client id too", async () => {
  for (const clientId of ["A", "N"]) {
    const page = await newTab(newDevice(kept([{ edit: undo, state: "sent", undoMeans: 2 }])));

    const first = await page.line(0);

    greet(first, clientId);

    if (clientId !== "A") {
      await sees(() => page.device.kept?.clientId, clientId);
    }

    await sees(() => page.lines.flatMap(digests), [undo.digest]);
    expect(page.device.kept?.edits).toMatchObject([{ state: "sent", undoMeans: 2 }]);
  }
});

test("a click writes what an undo means, and nothing else has it", async () => {
  const page = await newTab();
  const server = await page.line(0);

  greet(server);
  await sees(() => page.client.picture().runs.length, 1);
  await page.client.add({ kind: "undo", target: 2 });
  await page.client.add({ kind: "changes", changes: [set("one", "x", 7)] });
  expect(page.device.kept?.edits.map(({ undoMeans }) => undoMeans)).toEqual([2, undefined]);
  expect(server.said[0]?.kind, "look at undoMeaning when you raise the protocol").toMatchObject({
    value: { protocol: 7 },
  });
});
