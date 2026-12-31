import { decodeEntry, encodeEntry } from "@sanguine.build/proto/v1";
import { expect, test } from "vite-plus/test";

import { ask, type Core } from "../src/core.ts";
import { largeRun, long, type Log, undoneEarly, undoneLate } from "./format-6.ts";
import {
  asks,
  brief,
  decide,
  load,
  loadPart,
  newCore,
  plain,
  readEntries,
  stored,
  takeAll,
  undoRun,
  view,
} from "./words.ts";

const logs: ReadonlyArray<[what: string, log: Log, entries: number]> = [
  ["a run undone before 1,000 others ended", undoneEarly(), 2006],
  ["a run that wrote on 70 objects", largeRun(), 23],
];

function add(core: Core, after: number, entries: ReadonlyArray<Uint8Array>): void {
  for (let at = 0; at < entries.length; at += 10) {
    const some = entries.slice(at, at + 10);

    expect(brief(core, load(after + at, ...some)), `the entries after ${after + at}`).toBe(
      "nothing",
    );
  }
}

async function open(entries: ReadonlyArray<Uint8Array>): Promise<Core> {
  const core = await newCore();
  add(core, 0, entries);

  return core;
}

async function throughSnapshot(core: Core): Promise<Core> {
  const opened = await newCore();

  for (const part of takeAll(core)) {
    expect(brief(opened, loadPart(part)), "a part of the snapshot").toMatch(/^(nothing|loaded)$/u);
  }

  return opened;
}

function canvasOf(core: Core): Log["canvas"] {
  const { objects } = view(core, "confirmed").whole;

  return Object.fromEntries(
    objects.map(({ id, fields, point, placeWriter, pointWriter }) => [
      id,
      {
        place: placeWriter,
        point: `${point.x} ${point.y} by ${pointWriter}`,
        ...Object.fromEntries(
          fields.map(({ name, value, writer }) => {
            const content = plain(value);

            return [name, `${content === long ? "the long text" : String(content)} by ${writer}`];
          }),
        ),
      },
    ]),
  );
}

function clickAgain(core: Core, { run, undoneAt, asked, tooOld }: Log): void {
  for (const [name, by] of [
    ["Y1/y", "yve"],
    ["Z1/z", "zoe"],
  ] as const) {
    const heard = tooOld ? "refused runTooOld" : `undone at ${undoneAt}`;

    expect(brief(core, decide(asks(name, by, undoRun(run))))).toBe(
      `${name.slice(0, 2)} ${heard}`,
    );
  }

  expect(brief(core, decide(asks(asked.name, asked.by, undoRun(run))))).toBe(
    `D1 saved at ${undoneAt}`,
  );
}

function decideUndo(core: Core, { entries, run, undoneAt, asked, canvas }: Log): void {
  const said = ask(core, decide(asks(asked.name, asked.by, undoRun(run))));
  const expected = entries.slice(undoneAt - 1, undoneAt);
  const made = said.case === "toStore" ? said.value.entries : [];

  expect(said.case).toBe("toStore");
  expect(readEntries(made)).toEqual(readEntries(expected));
  expect(Buffer.compare(Buffer.concat(made), Buffer.concat(expected)), "the same bytes").toBe(0);
  expect(brief(core, stored(undoneAt))).toBe(`D1 saved at ${undoneAt}`);
  expect(canvasOf(core)).toEqual(canvas);
}

test.each(logs)("the bytes are those of format 6: %s", (_, { entries }, length) => {
  expect(entries).toHaveLength(length);

  for (const [index, bytes] of entries.entries()) {
    const entry = decodeEntry(bytes);

    if (!entry.ok) {
      expect.fail(`entry ${index + 1} is ${entry.refusal.reason} at byte ${entry.refusal.at}`);
    }

    const again = encodeEntry(entry.value);

    expect(entry.value.format).toBe(6);
    expect(again.ok && Buffer.compare(again.bytes, bytes) === 0, `entry ${index + 1}`).toBe(true);
  }
});

test.each(logs)("a log of format 6 opens as it was: %s", async (_, log) => {
  const core = await open(log.entries);

  expect(view(core, "confirmed").whole.head).toBe(log.entries.length);
  expect(canvasOf(core)).toEqual(log.canvas);
});

test.each(logs)("a second click hears of the first undo: %s", async (_, log) => {
  clickAgain(await open(log.entries), log);
});

test.each(logs)("until a rule sets an end, the undo is decided: %s", async (_, log) => {
  const before = log.entries.slice(0, log.undoneAt - 1);

  decideUndo(await open(before), log);
  decideUndo(await throughSnapshot(await open(before)), log);
});

test.each(logs)("until a rule sets an end, a snapshot has each run: %s", async (_, log) => {
  const opened = await throughSnapshot(await open(log.entries));

  expect(canvasOf(opened)).toEqual(log.canvas);
  clickAgain(opened, log);
});

test("a log undone after 1,000 closings is not valid in format 6", async () => {
  const log = undoneLate();
  const before = log.entries.slice(0, log.undoneAt - 1);
  const core = await open(before);

  expect(brief(core, load(before.length, ...log.entries.slice(before.length)))).toBe(
    "fault badEntry",
  );
});
