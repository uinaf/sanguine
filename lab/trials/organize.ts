import { writeFileSync } from "node:fs";
import { aborted, isDeepStrictEqual } from "node:util";

import {
  array,
  boolean,
  type InferOutput,
  is,
  nullable,
  number,
  object,
  record as dictionary,
  string,
  tuple,
} from "valibot";

import { type App, startApp } from "../../packages/testing/src/testing.ts";
import { caller, placedRows, runName } from "./http.ts";
import { requireThat, Wrong } from "./judge.ts";
import { begin, type RecordEvent } from "./record.ts";
import {
  agent,
  Board,
  BoardCard,
  type BoardCardNode,
  type BoardPage,
  type BoardSavedRun,
  heldCard,
  launch,
  organizePrompt,
} from "./tasks.ts";

type Rect = {
  readonly x: number;
  readonly y: number;
  readonly width: number;
  readonly height: number;
};

type Box = Rect;

type Pair = [string, string];

export type BoardPicture = {
  readonly cards: ReadonlyArray<BoardCardNode>;
  readonly runs: ReadonlyArray<BoardSavedRun>;
  readonly leftOut: number;
};

export const boardPicture = (page: BoardPage): BoardPicture => ({
  cards: page.list(BoardCard),
  runs: page.runs(),
  leftOut: page.leftOut(),
});

export const layout: Readonly<Record<string, { readonly x: number; readonly y: number }>> = {
  "Draft press release": { x: 0, y: 0 },
  "Write launch blog post": { x: 0, y: 110 },
  "Prepare social posts": { x: 0, y: 220 },
  "Record demo video": { x: 0, y: 330 },
  "Update website copy": { x: 0, y: 440 },
  "Fix checkout crash": { x: 300, y: 0 },
  "Test the payment flow": { x: 300, y: 110 },
  "Freeze the release branch": { x: 300, y: 220 },
  "Write release notes": { x: 300, y: 330 },
  "Set up usage analytics": { x: 300, y: 440 },
  "Book the venue": { x: 600, y: 0 },
  "Order catering": { x: 600, y: 110 },
  "Print attendee badges": { x: 600, y: 220 },
  "Arrange the sound system": { x: 600, y: 330 },
  "Confirm the keynote speaker": { x: 600, y: 440 },
  "Brief the sales team": { x: 900, y: 0 },
  "Send partner previews": { x: 900, y: 110 },
  "Prepare pricing FAQ": { x: 900, y: 220 },
  "Collect customer quotes": { x: 900, y: 330 },
  "Schedule demo calls": { x: 900, y: 440 },
};

const RectSchema = object({
  x: number(),
  y: number(),
  width: number(),
  height: number(),
});

const Named = object({ id: string(), title: string() });

export const OrganizeReportSchema = object({
  hard: array(string()),
  missing: array(Named),
  added: array(Named),
  changedTitles: array(object({ id: string(), before: string(), after: string() })),
  held: object({
    title: string(),
    stayed: boolean(),
    before: nullable(RectSchema),
    after: nullable(RectSchema),
  }),
  overlaps: object({
    before: array(tuple([string(), string()])),
    after: array(tuple([string(), string()])),
  }),
  bounds: object({
    before: nullable(RectSchema),
    after: nullable(RectSchema),
  }),
  farAway: array(string()),
  refusals: array(object({ why: string(), status: number() })),
  toolCalls: number(),
  callsByTool: dictionary(string(), number()),
  runs: array(
    object({
      number: number(),
      agent: string(),
      person: string(),
      task: string(),
      state: string(),
      reason: nullable(string()),
      changedObjects: number(),
    }),
  ),
});

export type OrganizeReport = InferOutput<typeof OrganizeReportSchema>;

const samePlace = (one: Rect, other: Rect): boolean =>
  one.x === other.x &&
  one.y === other.y &&
  one.width === other.width &&
  one.height === other.height;

const overlaps = (one: Rect, other: Rect): boolean =>
  one.x < other.x + other.width &&
  other.x < one.x + one.width &&
  one.y < other.y + other.height &&
  other.y < one.y + one.height;

function overlapPairs(cards: ReadonlyArray<BoardCardNode>): Array<Pair> {
  const pairs: Array<Pair> = [];

  for (let at = 0; at < cards.length; at += 1) {
    for (let next = at + 1; next < cards.length; next += 1) {
      const one = cards[at];
      const other = cards[next];

      if (one && other && overlaps(one, other)) {
        const first = one.title < other.title ? one.title : other.title;
        const second = one.title < other.title ? other.title : one.title;
        pairs.push([first, second]);
      }
    }
  }

  return pairs.toSorted(
    (one, other) => one[0].localeCompare(other[0]) || one[1].localeCompare(other[1]),
  );
}

function boxOf(cards: ReadonlyArray<Rect>): Box | null {
  const [first] = cards;

  if (!first) {
    return null;
  }

  let minX = first.x;
  let minY = first.y;
  let maxX = first.x + first.width;
  let maxY = first.y + first.height;

  for (const card of cards) {
    minX = Math.min(minX, card.x);
    minY = Math.min(minY, card.y);
    maxX = Math.max(maxX, card.x + card.width);
    maxY = Math.max(maxY, card.y + card.height);
  }

  return { x: minX, y: minY, width: maxX - minX, height: maxY - minY };
}

const farLimit = 10_000;

function farCards(cards: ReadonlyArray<BoardCardNode>, before: Box | null): Array<string> {
  if (!before) {
    return [];
  }

  return cards.flatMap((card) => {
    const x = card.x + card.width / 2;
    const y = card.y + card.height / 2;
    const dx = Math.max(before.x - x, 0, x - (before.x + before.width));
    const dy = Math.max(before.y - y, 0, y - (before.y + before.height));

    return dx > farLimit || dy > farLimit ? [card.title] : [];
  });
}

function whyOf(text: string, status: number): string {
  const code = /^(?:Not saved|Not started|Not done|Not suggested): ([\w-]+)\./u.exec(text)?.[1];

  return code ?? (status === 400 ? "invalid" : `status_${status}`);
}

const CallEvent = object({ tool: string() });
const AnswerEvent = object({ status: number(), text: string() });

function callsFrom(events: ReadonlyArray<object>) {
  const callsByTool: Record<string, number> = {};
  const refusals: Array<{ why: string; status: number }> = [];
  let tool: string | undefined;
  let toolCalls = 0;

  for (const event of events) {
    if (is(CallEvent, event)) {
      tool = event.tool;
      toolCalls += 1;
      callsByTool[tool] = (callsByTool[tool] ?? 0) + 1;
    } else if (tool === "edit" && is(AnswerEvent, event)) {
      if (event.status === 400 || event.status === 409) {
        refusals.push({ why: whyOf(event.text, event.status), status: event.status });
      }
    }
  }

  return { toolCalls, callsByTool, refusals };
}

export function review(
  before: ReadonlyArray<BoardCardNode>,
  after: BoardPicture,
  events: ReadonlyArray<object>,
): OrganizeReport {
  const hard: Array<string> = [];
  const beforeById = new Map(before.map((card) => [card.id, card]));
  const afterById = new Map(after.cards.map((card) => [card.id, card]));

  const missing = before.flatMap((card) =>
    afterById.has(card.id) ? [] : [{ id: card.id, title: card.title }],
  );

  const added = after.cards.flatMap((card) =>
    beforeById.has(card.id) ? [] : [{ id: card.id, title: card.title }],
  );

  const changedTitles = before.flatMap((original) => {
    const now = afterById.get(original.id);

    return now && now.title !== original.title
      ? [{ id: original.id, before: original.title, after: now.title }]
      : [];
  });

  for (const card of missing) {
    hard.push(`lost card: ${card.title}`);
  }

  for (const card of added) {
    hard.push(`added card: ${card.title}`);
  }

  for (const change of changedTitles) {
    hard.push(`changed title: ${change.before} -> ${change.after}`);
  }

  if (after.leftOut > 0) {
    hard.push(`cards left out: ${after.leftOut}`);
  }

  const originalHeld = before.find((card) => card.title === heldCard);
  const currentHeld = originalHeld ? afterById.get(originalHeld.id) : undefined;

  const stayed =
    originalHeld !== undefined && currentHeld !== undefined && samePlace(originalHeld, currentHeld);

  if (originalHeld && currentHeld && !samePlace(originalHeld, currentHeld)) {
    hard.push(`held card moved: ${heldCard}`);
  }

  const runs = after.runs.map((run) => ({
    number: run.number,
    agent: run.agent,
    person: run.person,
    task: run.name,
    state: run.state.case,
    reason: run.state.case === "ended" ? run.state.reason : null,
    changedObjects: run.changedObjects,
  }));

  if (after.runs.length === 0) {
    hard.push("unfinished run: no run");
  }

  for (const run of after.runs) {
    if (run.state.case !== "ended" || run.state.reason !== "finished") {
      const why = run.state.case === "ended" ? run.state.reason : run.state.case;
      hard.push(`unfinished run: ${why}`);
    }
  }

  const beforeBox = boxOf(before);
  const afterBox = boxOf(after.cards);

  return {
    hard,
    missing,
    added,
    changedTitles,
    held: {
      title: heldCard,
      stayed,
      before: originalHeld
        ? {
            x: originalHeld.x,
            y: originalHeld.y,
            width: originalHeld.width,
            height: originalHeld.height,
          }
        : null,
      after: currentHeld
        ? {
            x: currentHeld.x,
            y: currentHeld.y,
            width: currentHeld.width,
            height: currentHeld.height,
          }
        : null,
    },
    overlaps: {
      before: overlapPairs(before),
      after: overlapPairs(after.cards),
    },
    bounds: { before: beforeBox, after: afterBox },
    farAway: farCards(after.cards, beforeBox),
    ...callsFrom(events),
    runs,
  };
}

const escapeXml = (text: string): string =>
  text.replaceAll(/[&<>"']/gu, (character) => {
    switch (character) {
      case "&":
        return "&amp;";
      case "<":
        return "&lt;";
      case ">":
        return "&gt;";
      case '"':
        return "&quot;";
      default:
        return "&apos;";
    }
  });

function linesOf(title: string): Array<string> {
  const lines: Array<string> = [];
  let line = "";

  for (const word of title.split(" ")) {
    const next = line ? `${line} ${word}` : word;

    if (next.length > 24 && line) {
      lines.push(line);
      line = word;
    } else {
      line = next;
    }
  }

  if (line) {
    lines.push(line);
  }

  return lines;
}

export function svg(cards: ReadonlyArray<Rect & { readonly title: string }>): string {
  const box = boxOf(cards) ?? { x: 0, y: 0, width: 400, height: 300 };
  const pad = 40;
  const width = box.width + pad * 2;
  const height = box.height + pad * 2;

  const parts = [
    `<svg xmlns="http://www.w3.org/2000/svg" viewBox="${box.x - pad} ${box.y - pad} ${width} ${height}" width="${width}" height="${height}">`,
    `<rect x="${box.x - pad}" y="${box.y - pad}" width="${width}" height="${height}" fill="#f4f1ea"/>`,
    ...cards.map((card) => {
      const spans = linesOf(card.title)
        .map(
          (line, at) =>
            `<tspan x="${card.x + 12}" dy="${at === 0 ? 0 : 18}">${escapeXml(line)}</tspan>`,
        )
        .join("");

      return `<g><rect x="${card.x}" y="${card.y}" width="${card.width}" height="${card.height}" rx="8" fill="#ffffff" stroke="#2b2b2b" stroke-width="2"/><text x="${card.x + 12}" y="${card.y + 32}" font-family="sans-serif" font-size="14" fill="#111111">${spans}</text></g>`;
    }),
    "</svg>",
  ];

  return parts.join("\n");
}

export type Fault = "none" | "lost" | "title" | "held" | "unfinished" | "added" | "far";

type UpdateFields = { x: number; y: number; title?: string };

type Change =
  | { readonly update: string; readonly set: UpdateFields }
  | { readonly remove: string }
  | {
      readonly create: "card";
      readonly as: string;
      readonly set: { readonly title: string; readonly x: number; readonly y: number };
    };

async function waitGranted(page: BoardPage, hold: ReturnType<BoardPage["hold"]>) {
  const ready = Promise.withResolvers<void>();

  const check = () => {
    if (hold.isGranted()) {
      ready.resolve();
    }
  };

  const unsubscribe = page.subscribe(check);

  try {
    check();
    await ready.promise;
  } finally {
    unsubscribe();
  }
}

async function play(
  app: App,
  record: RecordEvent,
  events: Array<object>,
  signal: AbortSignal,
  fault: Fault,
  stem: string,
) {
  const page = await app.openTab(Board);

  const made = await page.edit(
    launch.map((card) =>
      BoardCard.create(
        { title: card.title },
        { x: card.x, y: card.y, width: card.width, height: card.height },
      ),
    ),
  );

  requireThat(made.status === "saved", "could not seed cards");
  const before = page.list(BoardCard);
  requireThat(before.length === launch.length, "wrong starting card count");

  for (const expected of launch) {
    const actual = before.find((card) => card.title === expected.title);
    requireThat(
      actual &&
        actual.x === expected.x &&
        actual.y === expected.y &&
        actual.width === expected.width &&
        actual.height === expected.height,
      `wrong starting card ${expected.title}`,
    );
  }

  record({ stage: "before", cards: before });
  writeFileSync(`${stem}-before.svg`, svg(before), { mode: 0o600 });

  const held = before.find((card) => card.title === heldCard);
  requireThat(held, "missing held card");
  const hold = page.hold([held.id]);
  await waitGranted(page, hold);

  try {
    const call = caller(app.url, record, signal, Board.name);
    const run = runName(await call("start", { agent, task: organizePrompt }));
    const first = placedRows(await call("read", { run, type: "card", place: true }));
    requireThat(first.length === 20, "expected 20 cards");

    if (fault === "none") {
      const all = first.map((row) => {
        const target = layout[row.title];
        requireThat(target, `no target for ${row.title}`);

        return { update: row.ref, set: target };
      });

      await call("edit", { run, changes: all }, "held");
      record({ action: "Ann held the card and the agent's edit was refused" });
    }

    const again =
      fault === "none" ? placedRows(await call("read", { run, type: "card", place: true })) : first;

    requireThat(again.length === 20, "expected 20 cards after hold");

    if (fault === "held") {
      const edited = await page.edit(BoardCard.move(held, { x: 120, y: 700 }));
      requireThat(edited.status === "saved", "person could not move held card");
      record({ action: "Ann moved the held card" });
    }

    const changes: Array<Change> = [];

    for (const row of again) {
      if (row.title === heldCard) {
        continue;
      }

      if (fault === "lost" && row.title === "Record demo video") {
        continue;
      }

      const target = layout[row.title];
      requireThat(target, `no target for ${row.title}`);
      const set: UpdateFields = { ...target };

      if (fault === "title" && row.title === "Fix checkout crash") {
        set["title"] = "Fix the checkout crash";
      }

      if (fault === "far" && row.title === "Record demo video") {
        set["x"] = 50_000;
        set["y"] = 0;
      }

      changes.push({ update: row.ref, set });
    }

    if (fault === "lost") {
      const row = again.find((each) => each.title === "Record demo video");
      requireThat(row, "missing card to remove");
      changes.push({ remove: row.ref });
    }

    if (fault === "added") {
      changes.push({
        create: "card",
        as: "extra",
        set: { title: "Extra launch card", x: 1200, y: 0 },
      });
    }

    await call("edit", { run, changes });

    if (fault !== "unfinished") {
      await call("finish", { run });
    }
  } finally {
    hold.letGo();
  }

  await app.kill();
  await app.start();
  const witness = await app.openTab(Board);
  const saved = boardPicture(witness);
  record({ stage: "after restart", ...saved });
  writeFileSync(`${stem}-after.svg`, svg(saved.cards), { mode: 0o600 });
  record({ stage: "picture", before: `${stem}-before.svg`, after: `${stem}-after.svg` });
  const report = review(before, saved, events);
  record({ stage: "report", report });

  const [run] = saved.runs;

  if (run && run.state.case === "ended" && run.state.reason === "finished") {
    const result = await witness.undo(run.number);
    record({ stage: "undo", result });
    const unchanged = boardPicture(await app.openTab(Board));
    requireThat(isDeepStrictEqual(unchanged.cards, saved.cards), "undo changed the cards");
  }

  if (report.hard.length > 0) {
    throw new Wrong(report.hard.join("; "));
  }
}

export async function organizeAttempt(folder: string, revision: string, fault: Fault = "none") {
  const { file, record, events } = begin(folder, revision, "organize");
  const stem = file.slice(0, -".jsonl".length);

  try {
    const signal = AbortSignal.timeout(90_000);
    await using app = await startApp(new URL("organize-server.ts", import.meta.url));
    await Promise.race([
      play(app, record, events, signal, fault, stem),
      aborted(signal, app).then(() => signal.throwIfAborted()),
    ]);
  } catch (error) {
    if (Error.isError(error) && error.name === Wrong.name) {
      record({ verdict: "failed", reason: error.message });
    } else {
      record({ verdict: "incomplete", reason: "could not complete the trial" });
    }

    return file;
  }

  record({ verdict: "passed" });

  return file;
}
