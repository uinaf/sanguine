import { literal, parse, picklist, pipe, regex, strictObject, string } from "valibot";
import { expect, onTestFinished, test, vi } from "vite-plus/test";

import { historyOf, openOn } from "../../../packages/client/src/inside.ts";
import { defineCanvas, defineNode, field } from "../../../packages/core/src/define/define.ts";
import { newAgentTabs, sees } from "../../../packages/server/test/harness.ts";
import { openArtists } from "../src/local.ts";

const Stroke = defineNode("stroke", {
  fields: { ink: field.string() },
  size: { width: 1, height: 1 },
});

const Drawing = defineCanvas("drawing", { nodes: [Stroke] });

const savedLine = strictObject({
  d: pipe(string(), regex(/^M-?\d+ -?\d+L-?\d+ -?\d+$/u)),
  x: literal(0),
  y: literal(0),
  width: literal(2),
  color: picklist(["white", "red"]),
});

async function studio(nextStroke = async (_stopped: AbortSignal) => {}, timeoutMs?: number) {
  const { openTab, readLog } = await newAgentTabs();

  const visit = async (id: string) => {
    const page = await openOn(Drawing, Drawing.name, openTab(Drawing.name, { id }));
    onTestFinished(() => page[Symbol.asyncDispose]());
    await page.loaded;

    return page;
  };

  const owner = await visit("ann");
  const notes: Array<string> = [];

  const drawing = openArtists({
    Drawing,
    Stroke,
    openTab,
    note: (line) => {
      notes.push(line);
    },
    nextStroke,
    ...(timeoutMs !== undefined && { timeoutMs }),
  });

  onTestFinished(() => drawing[Symbol.asyncDispose]());

  const marks = () => owner.list(Stroke, ({ ink }) => ink !== "");

  const ann = drawing.join("ann");
  const target = { history: historyOf(owner).shown, number: 2 };

  return { owner, drawing, visit, marks, notes, readLog, ann, target };
}

test.each([
  ["Pip", 35],
  ["Moss", 39],
  ["Orbit", 36],
] as const)(
  "%s saves a procedural run and undo keeps the visitor's stroke",
  async (artist, count) => {
    const { owner, ann, drawing, target, marks, notes, readLog } = await studio();
    const job = ann.summon(artist);
    expect(job?.artist).toBe(artist);
    expect(await job?.started).toEqual(target);
    await job?.done;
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
    const [first] = marks();

    if (!first) {
      throw new Error("No stroke to move");
    }

    const ink = JSON.stringify({ d: "M1 1L8 8", color: "white", width: 3, x: 5, y: 6 });
    expect(await owner.edit(Stroke.update(first, { ink }))).toMatchObject({ status: "saved" });
    expect(await drawing.join("ben").undo(target)).toBe(false);
    expect(await ann.undo({ ...target, history: "old" })).toBe(false);
    expect(await ann.undo(target)).toBe(true);
    await sees(() => marks().length, 1);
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
  },
);

test("a visitor can take a new slot while the artist draws; older blanks stay empty", async () => {
  const release = Promise.withResolvers<void>();
  const { owner, ann, marks, notes, visit } = await studio(() => release.promise);
  const ben = await visit("ben");
  const old = await ben.edit(Stroke.create({ ink: "" }));

  if (old.status !== "saved") {
    throw new Error(old.message);
  }

  const [blank] = old.nodes;
  const job = ann.summon("Pip");
  await sees(() => ben.list(Stroke, ({ ink }) => ink !== "").length, 1);
  const [slot] = ben.list(Stroke, ({ ink, id }) => ink === "" && id !== blank.id);

  if (!slot) {
    throw new Error("No new slot to fill");
  }

  const ink = JSON.stringify({ d: "M2 4L6 8", color: "red", width: 1, x: 0, y: 0 });
  expect(await ben.edit(Stroke.update(slot, { ink }))).toMatchObject({ status: "saved" });
  expect(await ben.edit(Stroke.create({ ink }))).toMatchObject({ status: "saved" });
  release.resolve();
  await job?.done;
  expect(notes.at(-1)).toContain("34 edits saved");
  expect(marks()).toHaveLength(36);
  expect(owner.get(Stroke, slot.id)?.ink).toBe(ink);
  expect(owner.get(Stroke, blank.id)?.ink).toBe("");
});

test("only the granted page can start, and a saved Stop ends work between strokes", async () => {
  const waiting = Promise.withResolvers<AbortSignal>();
  const release = Promise.withResolvers<void>();

  const { ann, target, drawing, marks, readLog } = await studio(async (stopped) => {
    waiting.resolve(stopped);
    await release.promise;
  });

  const other = drawing.join("ben");
  const gone = drawing.join("ann");
  await gone.leave();
  expect(gone.summon("Pip")).toBeUndefined();
  const job = ann.summon("Pip");
  expect(job?.artist).toBe("Pip");
  expect(await job?.started).toEqual(target);
  expect(other.summon("Pip")).toBeUndefined();
  expect(ann.summon("Pip")).toBeUndefined();

  try {
    const signal = await waiting.promise;
    await sees(() => marks().length, 1);
    expect(await other.stop(target)).toBe(false);
    expect(await gone.stop(target)).toBe(false);
    expect(await ann.stop(target)).toBe(true);
    await sees(() => signal.aborted, true);
  } finally {
    release.resolve();
  }

  await job?.done;
  expect(await ann.stop(target)).toBe(false);
  expect(marks()).toHaveLength(1);
  expect(await readLog()).toEqual([
    "1: ann undefined for undefined, edit",
    '2: Pip 2 for ann starts "Draw a procedural sketch"',
    "3: Pip 2 for ann, edit",
    "4: ann undefined for undefined ends 2, stopped",
  ]);
});

test("departure before the first room answer prevents a delayed start", async () => {
  const { openTab, silence, readLog } = await newAgentTabs();
  await using artists = openArtists({ Drawing, Stroke, openTab, note: () => {} });
  const visitor = artists.join("ann");
  silence();
  const job = visitor.summon("Moss");
  expect(job?.artist).toBe("Moss");
  await visitor.leave();
  expect(await job?.started).toBeUndefined();
  expect(await readLog()).toEqual([]);
});

test("Surprise takes only a free artist and last departure stops all active work", async () => {
  const blocked = Promise.withResolvers<void>();
  const { drawing, ann, owner, marks, readLog } = await studio(() => blocked.promise);
  const ben = drawing.join("ben");
  const pip = ann.summon("Pip");
  const orbit = ann.summon("Orbit");
  const surprise = ben.summon("Surprise");
  expect(surprise?.artist).toBe("Moss");
  expect(ann.summon("Surprise")).toBeUndefined();
  expect(ben.summon("Pip")).toBeUndefined();
  await sees(() => marks().length, 3);
  await ann.leave();
  await ann.leave();
  expect(owner.runs().map(({ state }) => state.case)).toEqual(["open", "open", "open"]);
  await ben.leave();
  await Promise.all([pip?.done, orbit?.done, surprise?.done]);
  blocked.resolve();
  await sees(() => owner.runs().filter(({ canStop }) => canStop).length, 0);
  expect(marks()).toHaveLength(3);
  const log = await readLog();
  expect(log.filter((line) => line.endsWith(", stopped"))).toHaveLength(3);
  expect(log.filter((line) => line.includes(" for ben, edit"))).toHaveLength(1);
});

function controlDeadline() {
  const deadlines: Array<AbortController> = [];
  const timeout = AbortSignal.timeout.bind(AbortSignal);

  const clock = vi.spyOn(AbortSignal, "timeout").mockImplementation((ms) => {
    if (ms !== 500) {
      return timeout(ms);
    }

    const controller = new AbortController();
    deadlines.push(controller);

    return controller.signal;
  });

  onTestFinished(() => clock.mockRestore());

  return deadlines;
}

test("a stalled artist times out, releases the reservation and cannot resume", async () => {
  const blocked = Promise.withResolvers<void>();
  const { ann, owner, marks, notes } = await studio(() => blocked.promise, 500);
  const deadlines = controlDeadline();
  const first = ann.summon("Orbit");
  await sees(() => marks().length, 1);
  expect(deadlines).toHaveLength(1);
  deadlines[0]?.abort(new DOMException("Expired", "TimeoutError"));
  await first?.done;
  expect(notes).toContain("Orbit: drawing timed out");
  expect(owner.runs()[0]?.state).toMatchObject({ case: "ended", reason: "stopped" });
  blocked.resolve();
  const next = ann.summon("Orbit");
  expect(next?.artist).toBe("Orbit");
  expect(deadlines).toHaveLength(2);
  await next?.done;
  expect(marks()).toHaveLength(37);
  expect(owner.runs()[0]?.state).toMatchObject({ case: "ended", reason: "finished" });
});

test("expiry stops that visitor's artist even when a second visitor stays", async () => {
  const blocked = Promise.withResolvers<void>();
  const { drawing, owner, marks, notes } = await studio(() => blocked.promise);
  expect(drawing.join("eve", () => 0).summon("Pip")).toBeUndefined();
  const visitor = drawing.join("ben", () => 500);
  const deadlines = controlDeadline();
  const job = visitor.summon("Orbit");
  expect(job).toBeDefined();
  await sees(() => marks().length, 1);
  await visitor.leave();
  expect(owner.runs()[0]?.state.case).toBe("open");
  expect(deadlines).toHaveLength(1);
  deadlines[0]?.abort(new DOMException("Expired", "TimeoutError"));
  await job?.done;
  expect(notes).toContain("Orbit: drawing timed out");
  expect(owner.runs()[0]?.state).toMatchObject({ case: "ended", reason: "stopped" });
  expect(marks()).toHaveLength(1);
  blocked.resolve();
});
