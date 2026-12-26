import { undoMeaning } from "../src/meaning.ts";
import { type Edit, ReconnectReason, type RunRequestKind } from "@sanguine.build/proto/v1";
import { expect, test } from "vite-plus/test";

import { bytesOf, created, entry, set, started } from "../../core/test/words.ts";
import { patience, places } from "../src/budget.ts";
import type { Kept, OpenEdit, Work } from "../src/client.ts";
import { nextToSend } from "../src/places.ts";
import {
  edit,
  entries,
  type Line,
  newDevice,
  newTab,
  openEdits,
  reconnected,
  refused,
  sees,
  taken,
  welcome,
  madeAs,
} from "./harness.ts";

const planner = "planner 2/ann";

const log = [
  bytesOf(entry("S1/s", "ann", [created("card", { x: 0 })])),
  bytesOf(started("P1/p", planner, "Move", 1)),
];

const stop: Work = { kind: "end", target: 2, reason: "stopped" };

const upTo = (last: number, first = 1): Array<number> =>
  Array.from({ length: last - first + 1 }, (_, index) => first + index);

const openEdit = (number: number, kind?: RunRequestKind): OpenEdit => ({
  state: "open",
  edit: {
    ...{
      clientId: "A",
      number,
      run: 0,
      countsIn: "",
      ...madeAs("A", number),
      seenIn: "",
      digest: new Uint8Array(32).fill(number).fill(7, 16),
    },
    changes: kind === undefined ? [set("card", "x", number)] : [],
    ...(kind !== undefined && { request: { kind } }),
  } satisfies Edit,
});

const kept = (more: ReadonlyArray<OpenEdit> = [], count = 200): Kept => ({
  ...{ person: "ann", clientId: "A", historyId: "history", nextNumber: count + more.length + 1 },
  edits: [...upTo(count).map((number) => openEdit(number)), ...more],
  unseen: [],
});

const sentOn = ({ said }: Line): Array<number> =>
  said.flatMap(({ kind }) => (kind.case === "edit" ? [kind.value.number] : []));

const part = (offset: number) => ({
  case: "part" as const,
  value: { position: 3, offset, size: 4000, bytes: new Uint8Array(1000) },
});

function greet(line: Line): void {
  line.tell(welcome(log.length));
  line.tell(entries(0, ...log));
}

async function backWith(record: Kept) {
  const tab = await newTab(newDevice(record));
  const server = await tab.line(0);

  greet(server);
  await sees(() => sentOn(server).length > 0, true);
  await taken(tab);

  return { ...tab, server };
}

test("a page with 200 edits has 64 on their way, and every one goes out once and in order", async () => {
  const tab = await backWith(kept());

  expect(sentOn(tab.server), "before any answer").toEqual(upTo(64));
  expect(
    tab.device.kept?.edits.filter(({ state }) => state === "open").length,
    "what the device knows as never sent",
  ).toBe(136);

  for (const number of upTo(200)) {
    tab.server.tell(refused(number, "objectMissing"));
    await taken(tab);
    expect(sentOn(tab.server).length, `after ${number} answers`).toBe(Math.min(64 + number, 200));
  }

  expect(sentOn(tab.server)).toEqual(upTo(200));
  expect(openEdits(tab.client)).toEqual([]);
});

test("a stop goes out at once while 200 edits wait", async () => {
  const tab = await backWith(kept());

  await tab.client.add(stop);
  await taken(tab);
  expect(sentOn(tab.server)).toEqual([...upTo(64), 201]);
});

test("after a new connection, the same 64 and the stop go out again, and no others", async () => {
  const tab = await backWith(kept());

  await tab.client.add(stop);
  await taken(tab);

  const again = await reconnected({ ...tab, server: tab.server });

  greet(again);
  await sees(() => sentOn(again).length, 65);
  await taken(tab);
  expect(sentOn(again)).toEqual([201, ...upTo(64)]);
});

test("an undo keeps its turn, and needs none of the 64 places", async () => {
  const undo = {
    ...openEdit(66, { case: "undoRun", value: { run: 2 } }),
    undoMeans: undoMeaning,
  };

  const tab = await backWith(kept([undo, openEdit(67)], 65));

  expect(sentOn(tab.server), "one change still waits before it").toEqual(upTo(64));
  tab.server.tell(refused(1, "objectMissing"));
  await taken(tab);
  expect(sentOn(tab.server), "64 changes are on their way again").toEqual(upTo(66));
  tab.server.tell(refused(2, "objectMissing"));
  await taken(tab);
  expect(sentOn(tab.server)).toEqual(upTo(67));
});

test("the end of an agent that is done stays behind its changes", async () => {
  const done = openEdit(65, { case: "endRun", value: { run: 2, reason: 1 } });
  const tab = await backWith(kept([done], 64));

  expect(sentOn(tab.server)).toEqual(upTo(64));
  tab.server.tell(refused(1, "objectMissing"));
  await taken(tab);
  expect(sentOn(tab.server)).toEqual(upTo(65));
});

test("an agent that is stopped sends its end behind its changes", () => {
  const stop = openEdit(66, { case: "endRun", value: { run: 2, reason: 2 } });
  const edits = [...upTo(65).map((number) => openEdit(number)), stop];

  const numbersOf = (isAgent: boolean) =>
    nextToSend(edits, new Set(), isAgent, 0).map(({ edit: { number } }) => number);

  expect(numbersOf(true)).toEqual(upTo(64));
  expect(numbersOf(false), "a person passes").toEqual([66, ...upTo(64)]);
});

test("a fifth stop waits for a place, and the changes go on", () => {
  const stops = upTo(6).map((number) =>
    openEdit(number, { case: "endRun", value: { run: number, reason: 2 } }),
  );

  const next = nextToSend([...stops, openEdit(7)], new Set([1]), false, 0);
  const numbers = next.map(({ edit: { number } }) => number);

  expect(numbers).toEqual([...upTo(places.requests, 2), 7]);

  const sent = stops.map((each): OpenEdit => ({ ...each, state: "sent" }));
  const done = nextToSend(sent.slice(1), new Set([1, 2, 3, 4]), false, 0);

  expect(
    done.map(({ edit: { number } }) => number),
    "the first one is done without an answer",
  ).toEqual([5]);
});

test("after a trap, the page sends again after a minute, and 64 at most", async () => {
  const tab = await backWith(kept());
  const before = sentOn(tab.server).length;

  tab.server.tell(refused(1, "trapped"));
  await taken(tab);
  expect(sentOn(tab.server).length, "it waits").toBe(before);
  tab.clock.pass(patience.trappedMs);
  await sees(() => tab.client.picture().isPaused, false);
  await taken(tab);
  expect(sentOn(tab.server).slice(before)).toEqual(upTo(65, 2));
});

test("an edit without an answer ends the connection, but not while a large entry arrives", async () => {
  const tab = await backWith(kept([], 1));

  for (const offset of [0, 1000, 2000]) {
    tab.clock.pass(patience.answerMs - 1);
    tab.server.tell(part(offset));
    await taken(tab);
    tab.clock.pass(1);
    await taken(tab);
    expect(tab.server.state, `after the part at ${offset}`).toBe("open");
  }

  tab.clock.pass(patience.answerMs);
  await sees(() => tab.server.state, "closed");
  expect(edit(tab.client, 1)).toEqual({ state: "sent" });
});

test("a full canvas says so until there is a place", async () => {
  const tab = await newTab();
  const server = await tab.line(0);

  server.tell({ case: "reconnect", value: { reason: ReconnectReason.full } });
  await sees(() => tab.client.picture().isFull, true);
  tab.clock.pass(patience.longestPauseMs);

  const again = await tab.line(1);

  greet(again);
  await sees(() => tab.client.picture().connection, "live");
  expect(tab.client.picture().isFull).toBe(false);
});
