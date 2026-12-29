import { literal, parse, picklist, pipe, regex, strictObject, string } from "valibot";
import { expect, onTestFinished, test } from "vite-plus/test";

import { openOn } from "../../../packages/client/src/inside.ts";
import { newAgentTabs, sees } from "../../../packages/server/test/harness.ts";
import { slots } from "../src/ink.ts";
import { Drawing, localDrawing, Stroke } from "../src/local.ts";
import type { Artist } from "../src/sketch.ts";

const savedLine = strictObject({
  d: pipe(string(), regex(/^M-?\d+ -?\d+L-?\d+ -?\d+$/u)),
  x: literal(0),
  y: literal(0),
  width: literal(2),
  color: picklist(["white", "red"]),
});

async function studio(artist: Artist, nextStroke?: (stopped: AbortSignal) => Promise<void>) {
  const { openTab, readLog } = await newAgentTabs();
  const visit = async (id: string) => {
    const page = await openOn(Drawing, Drawing.name, openTab(Drawing.name, { id }));
    onTestFinished(() => page[Symbol.asyncDispose]());
    await page.loaded;

    return page;
  };

  const owner = await visit("ann");
  const initial = await owner.initialize(
    Array.from({ length: slots }, () => Stroke.create({ ink: "" })),
  );

  if (initial.status !== "saved") {
    throw new Error(initial.message);
  }

  const notes: string[] = [];
  const drawing = localDrawing({
    owner,
    openTab,
    artist,
    seed: 17,
    blanks: initial.nodes.map(({ id }) => id),
    note: (line) => {
      notes.push(line);
    },
    ...(nextStroke && { nextStroke }),
  });
  onTestFinished(() => drawing[Symbol.asyncDispose]());

  const marks = () => owner.list(Stroke, ({ ink }) => ink !== "");

  return { owner, drawing, visit, marks, notes, readLog, blanks: initial.nodes };
}

test.each([
  ["Pip", 35],
  ["Moss", 39],
  ["Orbit", 36],
] as const)("%s saves a procedural run and undo keeps the visitor's stroke", async (artist, count) => {
  const { owner, drawing, marks, notes, readLog } = await studio(artist);
  expect(drawing.start(owner)).toBe(true);
  await sees(drawing.working, false);
  await sees(() => marks().length, count);
  const inks = marks().map(({ ink }) => parse(savedLine, JSON.parse(ink)));
  expect(new Set(inks.map(({ color }) => color))).toEqual(new Set(["white", "red"]));
  expect(owner.runs()).toMatchObject([
    {
      number: 2,
      agent: artist,
      person: "ann",
      changedObjects: count,
      canUndo: true,
      state: { case: "ended", reason: "finished" },
    },
  ]);
  expect(notes.at(-1)).toContain(`${count} edits saved`);
  expect(drawing.start(owner)).toBe(false);
  const [first] = marks();

  if (!first) {
    throw new Error("No stroke to move");
  }

  const ink = JSON.stringify({ d: "M1 1L8 8", color: "white", width: 3, x: 5, y: 6 });
  expect(await owner.edit(Stroke.update(first, { ink }))).toMatchObject({ status: "saved" });
  expect(await owner.undo(2)).toEqual({ status: "saved" });
  expect(marks()).toMatchObject([{ id: first.id, ink }]);
  expect(owner.runs()[0]?.state).toMatchObject({
    case: "undone",
    back: count - 1,
    kept: [{ node: first.id, field: "ink", why: "changed", by: { id: "ann" } }],
  });

  expect(await readLog()).toEqual([
    "1: ann undefined for undefined, edit",
    `2: ${artist} 2 for ann starts "Draw a procedural sketch"`,
    ...Array.from({ length: count }, (_, i) => `${i + 3}: ${artist} 2 for ann, edit`),
    `${count + 3}: ${artist} 2 for ann ends 2, finished`,
    `${count + 4}: ann undefined for undefined, edit`,
    `${count + 5}: ann undefined for undefined, undo`,
  ]);
});

test("a visitor can take an empty slot before the artist reaches it", async () => {
  const { owner, drawing, marks, blanks, notes } = await studio("Pip");
  const [slot] = blanks;

  if (!slot) {
    throw new Error("No blank to fill");
  }

  const ink = JSON.stringify({ d: "M2 4L6 8", color: "red", width: 1, x: 0, y: 0 });
  expect(await owner.edit(Stroke.update(slot, { ink }))).toMatchObject({ status: "saved" });
  expect(drawing.start(owner)).toBe(true);
  await sees(drawing.working, false);
  expect(notes.at(-1)).toContain("34 edits saved");
  expect(marks()).toHaveLength(35);
  expect(owner.get(Stroke, slot.id)?.ink).toBe(ink);
});

test("only the granted page can start, and a saved Stop ends work between strokes", async () => {
  const waiting = Promise.withResolvers<AbortSignal>();
  const release = Promise.withResolvers<void>();
  const { owner, drawing, marks, visit, readLog } = await studio("Pip", async (stopped) => {
    waiting.resolve(stopped);
    await release.promise;
  });

  const other = await visit("ben");
  expect(drawing.start(other)).toBe(false);
  expect(drawing.start(owner)).toBe(true);
  expect(drawing.start(owner)).toBe(false);

  try {
    const signal = await waiting.promise;
    await sees(() => marks().length, 1);
    expect(await owner.stop(2)).toEqual({ status: "saved" });
    await sees(() => signal.aborted, true);
  } finally {
    release.resolve();
  }

  await sees(drawing.working, false);
  expect(drawing.start(owner)).toBe(false);
  expect(marks()).toHaveLength(1);
  expect(await readLog()).toEqual([
    "1: ann undefined for undefined, edit",
    '2: Pip 2 for ann starts "Draw a procedural sketch"',
    "3: Pip 2 for ann, edit",
    "4: ann undefined for undefined ends 2, stopped",
  ]);
});
