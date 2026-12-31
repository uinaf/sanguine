import { expect, test } from "vite-plus/test";

import { openModel } from "../src/model.ts";
import { decodeEntry } from "../src/messages.ts";
import type { Author, Change } from "../src/messages.ts";
import { drag, make, move, remove, reorder } from "../src/placing.ts";
import { readView } from "../src/core.ts";
import { Run } from "../src/run.ts";
import type { Op } from "../src/run.ts";
import { ann, ben, bot, decide, runsOf, set, stored, Story, whole } from "../src/story.ts";
import { sameAuthor } from "../src/writers.ts";

const people = { one: bot(1), two: bot(2, "ann", "cat"), ben } as const;

type Who = keyof typeof people;

type Parents = ReadonlyMap<string, string>;

type Step = (parents: Parents, who: Who) => Change | null;

const on =
  (id: string, change: (parent: string, who: Who) => Change): Step =>
  (parents, who) => {
    const parent = parents.get(id);

    return parent === undefined ? null : change(parent, who);
  };

const into =
  (id: string, parent: string): Step =>
  (parents) => {
    const from = parents.get(id);
    const isThere = parent === "" || parents.has(parent);

    return from === undefined || from === parent || !isThere ? null : move(id, from, parent);
  };

const names = ["one", "two", "ben"] as const;

const numberOf = (who: Who): number => names.indexOf(who) + 1;

const steps: Readonly<Record<string, Step>> = {
  "sets a field of p": on("p", (_, who) => set("p", "x", whole(numberOf(who)))),
  "sets a new field of p": on("p", (_, who) => set("p", "y", whole(numberOf(who)))),
  "drags p": on("p", (parent, who) => drag("p", parent, numberOf(who))),
  "orders p": on("p", (parent, who) => reorder("p", parent, `9${numberOf(who)}`)),
  "moves p out": into("p", ""),
  "moves p into r": into("p", "r"),
  "moves q into p": into("q", "p"),
  "moves q out": into("q", ""),
  "deletes p": on("p", (parent) => remove("p", parent)),
  "deletes q": on("q", (parent) => remove("q", parent)),
  "makes n": (parents) => (parents.has("n") ? null : make("n")),
  "makes m in p": (parents) => (parents.has("m") || !parents.has("p") ? null : make("m", "p")),
  "moves p into n": into("p", "n"),
  "sets a field of n": on("n", (_, who) => set("n", "x", whole(numberOf(who)))),
  "deletes n": on("n", (parent) => remove("n", parent)),
};

interface Did {
  readonly who: Who;
  readonly what: string;
}

const everyStep: ReadonlyArray<Did> = Object.keys(steps).flatMap((what) =>
  names.map((who) => ({ who, what })),
);

const storiesOf = (length: number): ReadonlyArray<ReadonlyArray<Did>> =>
  length === 0
    ? [[]]
    : storiesOf(length - 1).flatMap((before) => everyStep.map((one) => [...before, one]));

const play = (run: Run<ReturnType<typeof openModel>>, ops: ReadonlyArray<Op>): void => {
  for (const op of ops) {
    for (const sent of run.plan(op).inputs) {
      run.send(sent);
    }
  }
};

const objectsOf = (run: Run<ReturnType<typeof openModel>>) =>
  readView(run.core, "confirmed").objects;

const tell = (story: ReadonlyArray<Did>) => {
  const run = new Run(openModel());
  const { edit, undo } = new Story();
  const canvas = [make("q"), make("p", "q", { fields: [{ name: "x", value: whole(0) }] })];
  play(run, [...runsOf(people.one, people.two), decide(edit(ann, ...canvas, make("r"))), stored]);
  const before = objectsOf(run);

  for (const { who, what } of story) {
    const parents = new Map(objectsOf(run).map(({ id, place }) => [id, place.parentId]));
    const change = steps[what]?.(parents, who);
    const { length } = run.log;

    if (!change) {
      return null;
    }

    play(run, [decide(edit(people[who], { ...change, seenUpTo: length })), stored]);

    if (run.log.length === length) {
      return null;
    }
  }

  return { run, before, undo: (who: Who) => undo(ann, numberOf(who)) };
};

const entriesOf = (run: Run<ReturnType<typeof openModel>>) =>
  run.log.map((bytes) => {
    const entry = decodeEntry(bytes);

    return entry.ok ? { ...entry.value, savedAt: 0 } : null;
  });

const say = (story: ReadonlyArray<Did>, order: ReadonlyArray<Who>): string =>
  [...story.map(({ who, what }) => `${who} ${what}`), ...order.map((who) => `undo ${who}`)].join(
    ", ",
  );

const orders = [
  ["one", "two"],
  ["two", "one"],
] as const;

type Undone = Extract<
  Extract<ReturnType<typeof decodeEntry>, { ok: true }>["value"]["kind"],
  { case: "undo" }
>["value"];

const isAllSaid = (
  objects: ReturnType<typeof objectsOf>,
  { objects: lines }: Undone,
  run: Author,
): boolean =>
  objects.every(({ id, placeWriter, pointWriter, fields }) => {
    const line = lines.find(({ objectId }) => objectId === id);

    if (line && line.objectStays !== 0) {
      return true;
    }

    const kept = new Set(line?.keptFields.map(({ field }) => field));

    const own = [
      { writer: placeWriter, isKept: Boolean(line?.placeStays) },
      { writer: pointWriter, isKept: Boolean(line?.pointStays) },
      ...fields.map(({ name, writer }) => ({ writer, isKept: kept.has(name) })),
    ];

    return own.every(({ writer, isKept }) => isKept || !sameAuthor(writer, run));
  });

interface Told {
  readonly stories: number;
  readonly restored: number;
}

const undoBoth = (
  story: ReadonlyArray<Did>,
  order: (typeof orders)[number],
  heldIds: ReadonlyArray<string>,
): "impossible" | "restored" | "undone" => {
  const apart = tell(story);
  const together = tell(story);

  if (!apart || !together) {
    return "impossible";
  }

  const name = `${say(story, order)}${heldIds.map((id) => `, while somebody holds ${id}`).join("")}`;

  for (const who of order) {
    const held = objectsOf(apart.run).filter(({ id }) => heldIds.includes(id));
    play(apart.run, [{ tag: "decide", proposals: [apart.undo(who)], heldIds }, stored]);
    const last = entriesOf(apart.run).at(-1)?.kind;

    if (last?.case !== "undo") {
      throw new Error(`the undo was not saved: ${name}`);
    }

    const after = objectsOf(apart.run);
    const isSaid = isAllSaid(after, last.value, people[who]);
    expect(isSaid, `what stays has a reason: ${name}`).toBe(true);
    const stillHeld = after.filter(({ id }) => heldIds.includes(id));
    expect(stillHeld, `the hold: ${name}`).toEqual(expect.arrayContaining(held));
  }

  const proposals = order.map((who) => together.undo(who));
  play(together.run, [{ tag: "decide", proposals, heldIds }, stored]);
  expect(entriesOf(together.run), `in one group: ${name}`).toEqual(entriesOf(apart.run));

  const [newest] = order;
  const from = story.findIndex(({ who }) => who === newest);

  const isInTurn =
    heldIds.length === 0 &&
    story.every(({ who }, at) => who !== "ben" && (from < 0 || at < from || who === newest));

  if (isInTurn) {
    expect(objectsOf(apart.run), `the canvas from before: ${name}`).toEqual(apart.before);
  }

  return isInTurn ? "restored" : "undone";
};

const search = (length: number, held: ReadonlyArray<string> = []): Told => {
  const ends = storiesOf(length).flatMap((story) =>
    orders.map((order) => undoBoth(story, order, held)),
  );

  return {
    stories: ends.filter((end) => end !== "impossible").length,
    restored: ends.filter((end) => end === "restored").length,
  };
};

const mostSteps = Number(process.env["UNDO_STEPS"] ?? 2);

test("two undos after each short story, apart and in one group", { timeout: 3_600_000 }, () => {
  const told = Array.from({ length: mostSteps }, (_, at) => search(at + 1));

  expect(told.slice(0, 2)).toEqual([
    { stories: 54, restored: 36 },
    { stories: 1368, restored: 456 },
  ]);
});

test.for(["p", "q", "n"])("two undos while somebody holds %s", { timeout: 3_600_000 }, (id) => {
  const told = Array.from({ length: mostSteps }, (_, at) => search(at + 1, [id]).stories);
  expect(told.slice(0, 2)).toEqual([54, 1368]);
});
