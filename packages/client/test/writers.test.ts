import {
  type Edit,
  type EntryKind,
  RunEnd,
  type Sender,
  type ServerMessageKind,
} from "@sanguine.build/proto/v1";
import { expect, test } from "vite-plus/test";

import { bytesOf, created, entry, entryOf, nameOfAuthor, set } from "../../core/test/words.ts";
import { settle } from "../../room/test/harness.ts";
import { patience } from "../src/budget.ts";
import type { Work } from "../src/client.ts";
import {
  card,
  entries,
  type Line,
  type LiveTab,
  newDevice,
  newTab,
  sees,
  type Store,
  taken,
  work,
} from "./harness.ts";

const writersOf = ({ client }: Pick<LiveTab, "client">): Record<string, string> =>
  Object.fromEntries(
    [...client.picture().objects.values()].map(({ id, fields }) => [
      id,
      fields.map(({ name, writer }) => `${name} by ${nameOfAuthor(writer)}`).join(", "),
    ]),
  );

const greeting = (name: string, position: number): ServerMessageKind => ({
  case: "welcome",
  value: { you: { id: name }, clientId: "A", historyId: "history", position, unreadUpTo: 0 },
});

test("a person sees their own open edit with their name, as the server gave it", async () => {
  const tab = await newTab();
  const server = await tab.line(0);

  server.tell(greeting("bob", 1));
  server.tell(entries(0, card));
  await taken(tab);
  await tab.client.add(work([set("card", "y", 1)]));
  expect(writersOf(tab)).toEqual({ card: "x by ann, y by bob" });
});

test("each page of a large canvas has its own numbers for the writers", async () => {
  const names = Array.from({ length: 17 }, (_, at) => `p${10 + at}`);
  const text = "t".repeat(65_536);
  const long = { a: text, b: text, c: text, d: "t".repeat(60_000) };
  const tab = await newTab();
  const server = await tab.line(0);

  server.tell(greeting("ann", 1 + names.length));
  server.tell(entries(0, card));

  for (const [index, name] of names.entries()) {
    server.tell(entries(index + 1, bytesOf(entry(`S${index + 2}/s`, name, [created(name, long)]))));
  }

  await taken(tab);
  expect(writersOf(tab)).toEqual({
    card: "x by ann",
    ...Object.fromEntries(
      names.map((name) => [name, ["a", "b", "c", "d"].map((at) => `${at} by ${name}`).join(", ")]),
    ),
  });
});

function sentIn({ said }: Line, number: number): Edit {
  const edits = said.flatMap(({ kind }) => (kind.case === "edit" ? [kind.value] : []));
  const sent = edits.find((edit) => edit.number === number);

  if (sent === undefined) {
    throw new Error(`the client did not send edit ${number}`);
  }

  return sent;
}

test("an agent acts in the run that it started, and ends it", async () => {
  const tab = await newTab();
  const server = await tab.line(0);
  const start = { kind: "start", name: "Tidy up", plannedObjects: 1 } as const;
  const you = { id: "bot", agent: { personId: "ann" } };

  server.tell({
    case: "welcome",
    value: { you, clientId: "A", historyId: "history", position: 1, unreadUpTo: 0 },
  });
  server.tell(entries(0, card));
  await taken(tab);

  const key = await tab.client.add(start);
  const { digest, request } = sentIn(server, 1);

  expect(request?.kind).toEqual({
    case: "startRun",
    value: { name: "Tidy up", plannedObjects: 1 },
  });

  const value = {
    clientId: "A",
    number: 1,
    digest,
    oldestOpenEdit: 1,
    name: "Tidy up",
    plannedObjects: 1,
  };

  const saved: EntryKind = { case: "runStarted", value };

  server.tell(entries(1, bytesOf(entryOf("A1/x", "bot 2/ann", () => saved))));
  await sees(
    () => tab.client.picture().list,
    [{ key, work: start, state: "saved", position: 2 }],
    "the start and its number",
  );

  const moved = {
    kind: "changes",
    changes: [{ ...set("card", "x", 1), seenUpTo: 2 }],
    run: 2,
    countsIn: "history",
  } as const;

  await tab.client.add(moved);
  expect(writersOf(tab)).toEqual({ card: "x by bot 2/ann" });

  const ending = {
    ...({ kind: "end", target: 2, reason: "finished", run: 2 } as const),
    countsIn: "history",
  };

  await tab.client.add(ending);
  expect(sentIn(server, 3)).toMatchObject({
    ...{ run: 2, countsIn: "history" },
    request: { kind: { case: "endRun", value: { run: 2, reason: RunEnd.finished } } },
  });
  expect(tab.client.picture().list.map((item) => item.work)).toEqual([start, moved, ending]);
});

const bot = (personId: string): Sender => ({ id: "bot", agent: { personId } });

const greets = (server: Line, you: Sender, clientId: string) => {
  server.tell({
    case: "welcome",
    value: { you, clientId, historyId: "history", position: 2, unreadUpTo: 0 },
  });
};

const runOfAnn: EntryKind = {
  case: "runStarted",
  value: {
    ...{ clientId: "Z", number: 1, oldestOpenEdit: 1, digest: new Uint8Array(32) },
    ...{ name: "Tidy up", plannedObjects: 1 },
  },
};

const inRun = { kind: "changes", changes: [set("card", "x", 1)], run: 2 } as const;
const finish = { kind: "end", target: 2, reason: "finished", run: 2 } as const;
const start = { kind: "start", name: "Again", plannedObjects: 1 } as const;
const stop = { kind: "end", target: 2, reason: "stopped" } as const;
const undo = { kind: "undo", target: 2 } as const;

test.each([
  ["a change and an end in a run", bot("ann"), bot("bob"), [inRun, finish]],
  ["a start", bot("ann"), bot("bob"), [start]],
  ["a click on Stop", { id: "ann" }, { id: "bob" }, [stop]],
  ["a click on Undo", { id: "ann" }, { id: "bob" }, [undo]],
] satisfies Array<[string, Sender, Sender, Array<Work>]>)(
  "%s that waits does not go out for the next person",
  async (_name, before, after, works) => {
    const store: Store = { records: new Map(), locks: new Set() };
    const device = newDevice(undefined, store);
    const tab = await newTab(device);
    const first = await tab.line(0);

    greets(first, before, "A");
    first.tell(entries(0, card, bytesOf(entryOf("Z1/x", "bot 2/ann", () => runOfAnn))));
    await sees(() => tab.client.picture().connection, "live");
    first.cut();

    for (const each of works.slice(1)) {
      await tab.client.add(each);
    }

    const written = Promise.withResolvers<void>();

    device.slow = written.promise;

    const clicked = tab.client.add(works[0] ?? stop);

    tab.clock.pass(patience.longestPauseMs);
    written.resolve();
    await clicked;

    const second = await tab.line(1);

    greets(second, after, "A");

    const third = await tab.line(2);

    greets(third, after, "B");
    await sees(() => tab.client.picture().connection, "live");
    await settle();
    expect(tab.client.picture().list).toEqual([]);
    expect(store.records.get("own")?.edits, "kept for the first person").toHaveLength(works.length);
    expect([second, third].flatMap(({ said }) => said.map(({ kind }) => kind.case))).toEqual([
      "hello",
      "hello",
    ]);
  },
);

async function liveFor(you: Sender) {
  const tab = await newTab();
  const server = await tab.line(0);

  greets(server, you, "A");
  server.tell(entries(0, card, bytesOf(entryOf("Z1/x", "bot 2/ann", () => runOfAnn))));
  await sees(() => tab.client.picture().connection, "live");

  return {
    tab,
    named: () =>
      server.said.flatMap(({ kind }) => (kind.case === "edit" ? [kind.value.countsIn] : [])),
  };
}

test("work about a run names the history of its number, and an agent has to say it", async () => {
  const person = await liveFor({ id: "ann" });

  await person.tab.client.add(work([set("card", "y", 1)]));
  await person.tab.client.add(stop);
  await person.tab.client.add(undo);
  expect(person.named()).toEqual(["", "history", "history"]);

  const agent = await liveFor(bot("ann"));

  await agent.tab.client.add(inRun, undefined, "history");
  await agent.tab.client.add(inRun);
  await agent.tab.client.add(finish);
  expect(agent.named()).toEqual(["history", "", ""]);
});

test.each([
  ["old", ["old", "old"]],
  [undefined, ["history", "history"]],
])("a request by hand in run 0 that names the history %s", async (countsIn, expected) => {
  const { tab, named } = await liveFor({ id: "ann" });
  const byHand = { run: 0, ...(countsIn !== undefined && { countsIn }) };

  await tab.client.add({ ...stop, ...byHand });
  await tab.client.add({ ...undo, ...byHand });
  expect(named()).toEqual(expected);
});

test("the end of a run keeps its history when the device is full", async () => {
  const { tab } = await liveFor(bot("ann"));

  tab.device.isFull = true;
  await expect(tab.client.add(finish, undefined, "history")).rejects.toThrow();
  expect(tab.client.picture().list).toMatchObject([
    { reason: "not kept", work: { ...finish, countsIn: "history" } },
  ]);
});

test("what is clicked while the next person signs in is nobody's work", async () => {
  const store: Store = { records: new Map(), locks: new Set() };
  const device = newDevice(undefined, store);
  const { startAnew } = device;
  const [asked, given] = [Promise.withResolvers<void>(), Promise.withResolvers<void>()];

  Object.assign(device, {
    startAnew: async () => {
      asked.resolve();
      await given.promise;
      await startAnew?.();
    },
  });

  const tab = await newTab(device);
  const first = await tab.line(0);

  greets(first, { id: "ann" }, "A");
  first.tell(entries(0, card, bytesOf(entryOf("Z1/x", "bot 2/ann", () => runOfAnn))));
  await sees(() => tab.client.picture().connection, "live");
  first.cut();
  tab.clock.pass(patience.longestPauseMs);
  greets(await tab.line(1), { id: "bob" }, "A");
  await asked.promise;

  const clicks = [work([set("card", "x", 1)]), stop, undo].map((each) =>
    expect(tab.client.add(each)).rejects.toThrow("somebody else"),
  );

  given.resolve();
  await Promise.all(clicks);
  expect(tab.client.picture().list).toEqual([]);

  const third = await tab.line(2);

  greets(third, { id: "bob" }, "B");
  await sees(() => tab.client.picture().connection, "live");
  await settle();
  expect(tab.client.picture().list).toEqual([]);
  expect(third.said.map(({ kind }) => kind.case)).toEqual(["hello"]);
});
