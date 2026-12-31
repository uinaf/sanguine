import { createHash } from "node:crypto";

import type { Change } from "@sanguine.build/proto/v1";
import { expect } from "vite-plus/test";

import type { Proposal } from "../../core/gen/core.ts";
import { ask, type Core } from "../../core/src/core.ts";
import {
  asks,
  brief,
  create,
  decide,
  edit,
  load,
  move,
  newCore,
  plain,
  readEntries,
  remove,
  seenUpTo,
  set,
  setOrder,
  startRun,
  stored,
  undoRun,
  view,
} from "../../core/test/words.ts";
import type { Step } from "../../testing/src/steps.ts";
import { claimed } from "../../testing/src/suite.ts";
import { takes } from "../../testing/src/takes.ts";
import type { Batch, ClaimingJournal, Place } from "../src/journal.ts";

/** Storage that a test closes and opens again. Nothing else has it open while the commit dies. */
export type Reopened = {
  readonly open: () => Promise<{ journal: ClaimingJournal; close: () => Promise<void> }>;
  /** Sends a batch from another process, and kills the commit at this step. */
  readonly dies: (batch: Batch, step: Step) => Promise<void>;
};

const changesInUnit = 8;
const changesInEdit = 400;
const oldKinds = ["move", "drag", "resize", "order", "delete"] as const;
const small = { width: 100, height: 50 };
const large = { width: 200, height: 120 };
const there = { order: "90", x: 64, y: 32 };

const drag = (objectId: string): Change => ({
  seenUpTo: 0,
  kind: {
    case: "setPoint",
    value: { objectId, from: { parentId: "" }, point: { x: there.x, y: there.y } },
  },
});

const resize = (objectId: string): ReadonlyArray<Change> => [
  drag(objectId),
  set(objectId, "width", large.width),
  set(objectId, "height", large.height),
];

const cardsOf = (unit: number): ReadonlyArray<Change> =>
  oldKinds.map((kind) => create(`${kind} ${unit}`, small));

const workOn = (unit: number): ReadonlyArray<Change> => [
  move(`move ${unit}`, { in: "frame", ...there }, ""),
  drag(`drag ${unit}`),
  ...resize(`resize ${unit}`),
  setOrder(`order ${unit}`, there.order),
  remove(`delete ${unit}`),
  create(`create ${unit}`, large),
];

const sameAgain: ReadonlyArray<Change> = [
  move("move 0", { in: "frame", ...there }, "frame"),
  drag("drag 0"),
  ...resize("resize 0"),
  setOrder("order 0", there.order),
  set("create 0", "width", large.width),
];

const asBefore = 'in "" at 80 by ann, on 0, 0 by ann, height 50 by ann, width 100 by ann';

const wantedAfter = (units: number, run: number): Record<string, string> => ({
  ...Object.fromEntries(
    Array.from({ length: units }, (_, unit) =>
      oldKinds.map((kind) => [`${kind} ${unit}`, asBefore] as const),
    ).flat(),
  ),
  frame: 'in "" at 80 by ann, on 0, 0 by ann',
  "move 0": 'in "frame" at 90 by cid, on 64, 32 by cid, height 50 by ann, width 100 by ann',
  "drag 0": 'in "" at 80 by ann, on 64, 32 by cid, height 50 by ann, width 100 by ann',
  "resize 0": 'in "" at 80 by ann, on 64, 32 by cid, height 120 by cid, width 200 by cid',
  "order 0": 'in "" at 90 by cid, on 0, 0 by ann, height 50 by ann, width 100 by ann',
  "create 0": `in "" at 80 by bot ${run}/ann, on 0, 0 by bot ${run}/ann, height 120 by bot ${run}/ann, width 200 by cid`,
});

const cardsIn = (core: Core): Record<string, string> =>
  Object.fromEntries(
    view(core, "confirmed").whole.objects.map(
      ({ id, place, placeWriter, point, pointWriter, fields }) => [
        id,
        [
          `in "${place.parentId}" at ${Buffer.from(place.order).toString("hex")} by ${placeWriter}`,
          `on ${point.x}, ${point.y} by ${pointWriter}`,
          ...fields
            .map(({ name, value, writer }) => `${name} ${String(plain(value))} by ${writer}`)
            .toSorted(),
        ].join(", "),
      ],
    ),
  );

const digestsOf = (log: ReadonlyArray<Uint8Array>): ReadonlyArray<string> =>
  log.map((entry) => createHash("sha256").update(entry).digest("hex"));

async function pagesOf(journal: ClaimingJournal, from: Place) {
  const pages: Array<ReadonlyArray<Uint8Array>> = [];

  for (let after = 0; ;) {
    const reading = await journal.read(from, after);

    if (reading.tag !== "entries") {
      throw new Error(`cannot read after ${after}: ${reading.tag}`);
    }

    if (reading.entries.length === 0) {
      expect(after, "the head of the log").toBe(reading.head);

      return pages;
    }

    pages.push(reading.entries.map(({ entry }) => entry));
    after += reading.entries.length;
  }
}

function countNative(log: ReadonlyArray<Uint8Array>, run: number): Record<string, number> {
  const counts: Record<string, number> = {};

  for (const { kind, writers } of readEntries(log)) {
    if (kind.case === "edit" && writers[0]?.agent?.run === run) {
      for (const { kind: change } of kind.value.changes) {
        counts[change.case] = (counts[change.case] ?? 0) + 1;
      }
    }
  }

  return counts;
}

/**
 * A run moves, drags, resizes, orders, deletes and creates cards. Then somebody writes the same values
 * again, and one undo is killed at a step. The next owner sends it again, and another one replays the log.
 */
export async function undoNativeWork(
  { open, dies }: Reopened,
  { changes, step }: { readonly changes: number; readonly step: Step },
): Promise<void> {
  const units = changes / changesInUnit;
  const eachUnit = Array.from({ length: units }, (_, unit) => unit);
  const first = await open();
  const { batch } = await claimed(first.journal);
  const core = await newCore();
  const log: Array<Uint8Array> = [];
  let edits = 0;

  function batchOf(proposal: Proposal): Batch {
    const said = ask(core, decide(proposal));

    if (said.case !== "toStore") {
      throw new Error(`expected an entry after ${log.length}, got ${said.case}`);
    }

    const { entries, expectedHead } = said.value;

    expect(entries, "one entry for each edit").toHaveLength(1);
    log.push(...entries);

    return { ...batch, batchId: `batch ${expectedHead}`, expectedHead, entries };
  }

  async function save(proposal: Proposal): Promise<void> {
    expect(await first.journal.commit(batchOf(proposal))).toEqual({
      ...{ tag: "stored", head: log.length },
    });
    ask(core, stored(log.length));
  }

  async function writes(author: string, all: ReadonlyArray<Change>): Promise<void> {
    for (let from = 0; from < all.length; from += changesInEdit) {
      const part = all.slice(from, from + changesInEdit);

      await save(seenUpTo(log.length, edit(`A${(edits += 1)}/a`, author, part)));
    }
  }

  await writes("ann", [create("frame"), ...eachUnit.flatMap(cardsOf)]);
  await save(asks("B1/b", "bot for ann", startRun()));

  const run = log.length;

  await writes(`bot ${run}/ann`, eachUnit.flatMap(workOn));
  await writes("cid", sameAgain);

  const undo = batchOf(asks("C1/c", "ben", undoRun(run)));

  await first.close();
  await dies(undo, step);

  const second = await open();
  const { fence, head } = await takes(second.journal, batch.canvas);
  const isStored = step === "after the commit";

  expect(head, `the head after a kill ${step}`).toBe(isStored ? log.length : log.length - 1);
  expect(digestsOf((await pagesOf(second.journal, { ...batch, fence })).flat())).toEqual(
    digestsOf(log.slice(0, head)),
  );
  expect(await second.journal.commit({ ...undo, fence }), "the same undo again").toEqual({
    ...{ tag: "stored", head: log.length },
  });
  await second.close();

  const third = await open();
  const pages = await pagesOf(third.journal, { ...batch, fence });
  const copy = await newCore();
  let after = 0;

  await third.close();
  expect(digestsOf(pages.flat()), "each entry once").toEqual(digestsOf(log));

  for (const page of pages) {
    expect(brief(copy, load(after, ...page))).toBe("nothing");
    after += page.length;
  }

  expect(cardsIn(copy)).toEqual(wantedAfter(units, run));
  expect(brief(copy, decide(asks("D1/d", "dan", undoRun(run)))), "a second undo").toBe(
    `D1 undone at ${log.length}`,
  );
  expect(countNative(log, run)).toEqual({
    ...{ moved: units, pointSet: 2 * units, fieldSet: 2 * units },
    ...{ orderSet: units, deleted: units, created: units },
  });
  expect(readEntries(log).filter(({ kind }) => kind.case === "undo")).toHaveLength(1);
}
