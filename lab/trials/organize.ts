import { writeFileSync } from "node:fs";
import { createServer } from "node:http";
import { buffer } from "node:stream/consumers";
import { setTimeout as sleep } from "node:timers/promises";
import {
  array,
  boolean,
  type InferOutput,
  is,
  literal,
  nullable,
  number,
  object,
  parse,
  string,
  tuple,
} from "valibot";
import { startApp } from "../../packages/testing/src/testing.ts";
import { runName } from "./http.ts";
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
  person,
} from "./tasks.ts";

type Rect = { x: number; y: number; width: number; height: number };

type Named = { id: string; title: string };

type TitleChange = { id: string; before: string; after: string };

const RectSchema = object({ x: number(), y: number(), width: number(), height: number() });
const NamedSchema = object({ id: string(), title: string() });
const TitleChangeSchema = object({ id: string(), before: string(), after: string() });

const KeptSchema = object({
  node: string(),
  title: string(),
  what: string(),
  why: string(),
  by: nullable(string()),
});

export type BoardPicture = {
  cards: ReadonlyArray<BoardCardNode>;
  runs: ReadonlyArray<BoardSavedRun>;
  leftOut: number;
};

const boardPicture = (page: BoardPage): BoardPicture => ({
  cards: page.list(BoardCard),
  runs: page.runs(),
  leftOut: page.leftOut(),
});

const groups = [
  "Draft press release|Write launch blog post|Prepare social posts|Record demo video|Update website copy",
  "Fix checkout crash|Test the payment flow|Freeze the release branch|Write release notes|Set up usage analytics",
  "Book the venue|Order catering|Print attendee badges|Arrange the sound system|Confirm the keynote speaker",
  "Brief the sales team|Send partner previews|Prepare pricing FAQ|Collect customer quotes|Schedule demo calls",
].map((line) => line.split("|"));

export const layout: Readonly<Record<string, { x: number; y: number }>> = Object.fromEntries(
  groups.flatMap((titles, column) =>
    titles.map((title, row) => [title, { x: column * 300, y: row * 110 }]),
  ),
);

export const personMoves = [
  { title: "Draft press release", x: 40, y: 40 },
  { title: "Fix checkout crash", x: 1500, y: 0 },
  { title: "Book the venue", x: 1500, y: 150 },
] as const;

export const OrganizeReportSchema = object({
  hard: array(string()),
  missing: array(NamedSchema),
  added: array(NamedSchema),
  changedTitles: array(TitleChangeSchema),
  held: object({
    title: string(),
    stayed: boolean(),
    before: nullable(RectSchema),
    after: nullable(RectSchema),
  }),
  refusals: array(object({ why: string(), status: number() })),
  toolCalls: number(),
});

export type OrganizeReport = InferOutput<typeof OrganizeReportSchema>;

export const UndoReportSchema = object({
  hard: array(string()),
  undone: boolean(),
  kept: array(KeptSchema),
  moved: array(string()),
  unlisted: array(string()),
  held: object({ title: string(), stayed: boolean(), place: nullable(RectSchema) }),
  notBack: array(string()),
  missing: array(NamedSchema),
  added: array(NamedSchema),
  changedTitles: array(TitleChangeSchema),
  secondUndo: object({ status: string(), changed: array(string()) }),
});

export type UndoReport = InferOutput<typeof UndoReportSchema>;

const placeOf = ({ x, y, width, height }: Rect): Rect => ({ x, y, width, height });

const samePlace = (one: Rect, other: Rect): boolean =>
  one.x === other.x &&
  one.y === other.y &&
  one.width === other.width &&
  one.height === other.height;

const whyOf = (text: string, status: number): string =>
  /^(?:Not saved|Not started|Not done|Not suggested): ([\w-]+)\./u.exec(text)?.[1] ??
  (status === 400 ? "invalid" : `status_${status}`);

const CallEvent = object({ tool: string() });
const AnswerEvent = object({ status: number(), text: string() });

function callsFrom(events: ReadonlyArray<object>) {
  const refusals: Array<{ why: string; status: number }> = [];
  let tool: string | undefined;
  let toolCalls = 0;

  for (const event of events) {
    if (is(CallEvent, event)) {
      tool = event.tool;
      toolCalls += 1;
    } else if (tool === "edit" && is(AnswerEvent, event) && [400, 409].includes(event.status)) {
      refusals.push({ why: whyOf(event.text, event.status), status: event.status });
    }
  }

  return { toolCalls, refusals };
}

function changesSince(before: ReadonlyArray<BoardCardNode>, cards: ReadonlyArray<BoardCardNode>) {
  const beforeById = new Map(before.map((card) => [card.id, card]));
  const cardsById = new Map(cards.map((card) => [card.id, card]));

  const missing = before.flatMap((card) =>
    cardsById.has(card.id) ? [] : [{ id: card.id, title: card.title }],
  );

  const added = cards.flatMap((card) =>
    beforeById.has(card.id) ? [] : [{ id: card.id, title: card.title }],
  );

  const changedTitles = before.flatMap((original) => {
    const now = cardsById.get(original.id);

    return now && now.title !== original.title
      ? [{ id: original.id, before: original.title, after: now.title }]
      : [];
  });

  const moved = before.flatMap((original) => {
    const now = cardsById.get(original.id);

    return now && !samePlace(original, now) ? [original.title] : [];
  });

  return { beforeById, cardsById, missing, added, changedTitles, moved };
}

const changeHard = (
  missing: Array<Named>,
  added: Array<Named>,
  changedTitles: Array<TitleChange>,
): Array<string> => [
  ...missing.map((card) => `lost card: ${card.title}`),
  ...added.map((card) => `added card: ${card.title}`),
  ...changedTitles.map((c) => `changed title: ${c.before} -> ${c.after}`),
];

function heldState(before: ReadonlyArray<BoardCardNode>, cardsById: Map<string, BoardCardNode>) {
  const original = before.find((card) => card.title === heldCard);
  const now = original ? cardsById.get(original.id) : undefined;

  return {
    original,
    now,
    stayed: original !== undefined && now !== undefined && samePlace(original, now),
  };
}

export function review(
  before: ReadonlyArray<BoardCardNode>,
  after: BoardPicture,
  events: ReadonlyArray<object>,
): OrganizeReport {
  const { cardsById, missing, added, changedTitles } = changesSince(before, after.cards);
  const hard = changeHard(missing, added, changedTitles);

  if (after.leftOut > 0) {
    hard.push(`cards left out: ${after.leftOut}`);
  }

  const held = heldState(before, cardsById);

  if (held.original && held.now && !held.stayed) {
    hard.push(`held card moved: ${heldCard}`);
  }

  if (after.runs.length === 0) {
    hard.push("unfinished run: no run");
  }

  for (const run of after.runs) {
    if (run.state.case !== "ended" || run.state.reason !== "finished") {
      hard.push(
        `unfinished run: ${run.state.case === "ended" ? run.state.reason : run.state.case}`,
      );
    }
  }

  return {
    hard,
    missing,
    added,
    changedTitles,
    held: {
      title: heldCard,
      stayed: held.stayed,
      before: held.original ? placeOf(held.original) : null,
      after: held.now ? placeOf(held.now) : null,
    },
    ...callsFrom(events),
  };
}

export function reviewUndo(
  before: ReadonlyArray<BoardCardNode>,
  undone: BoardPicture,
  afterSecond: BoardPicture,
  secondStatus: string,
): UndoReport {
  const {
    beforeById,
    cardsById,
    missing,
    added,
    changedTitles,
    moved: changed,
  } = changesSince(before, undone.cards);

  const hard = changeHard(missing, added, changedTitles);
  const [run] = undone.runs;
  const isUndone = run?.state.case === "undone";

  if (!isUndone) {
    hard.push(`undo not saved: ${run?.state.case ?? "no run"}`);
  }

  const kept =
    isUndone && run
      ? run.state.kept.map((part) => ({
          node: part.node,
          title: beforeById.get(part.node)?.title ?? part.node,
          what: part.what,
          why: part.why,
          by: "by" in part ? (part.by?.id ?? null) : null,
        }))
      : [];

  const moved: Array<string> = [];
  const unlisted: Array<string> = [];

  for (const move of personMoves) {
    const original = before.find((card) => card.title === move.title);

    if (!original) {
      continue;
    }

    const now = cardsById.get(original.id);

    if (!now || !samePlace(now, { ...move, width: original.width, height: original.height })) {
      moved.push(move.title);
    }

    if (
      !kept.some(
        (part) =>
          part.node === original.id &&
          part.what === "point" &&
          part.why === "changed" &&
          part.by === person,
      )
    ) {
      unlisted.push(move.title);
    }
  }

  hard.push(...moved.map((title) => `person move did not stay: ${title}`));
  hard.push(...unlisted.map((title) => `person move not listed: ${title}`));
  const held = heldState(before, cardsById);

  if (held.original && held.now && !held.stayed) {
    hard.push(`held card moved after undo: ${heldCard}`);
  }

  const personTitles = new Set<string>(personMoves.map((move) => move.title));
  const notBack = changed.filter((title) => !personTitles.has(title) && title !== heldCard);
  hard.push(...notBack.map((title) => `card not back: ${title}`));
  const second = changesSince(undone.cards, afterSecond.cards);

  const secondChanged = [
    ...new Set([
      ...second.missing.map((card) => card.title),
      ...second.added.map((card) => card.title),
      ...second.changedTitles.map((change) => change.before),
      ...second.moved,
    ]),
  ];

  if (secondChanged.length > 0) {
    hard.push(`second undo changed: ${secondChanged.join(", ")}`);
  }

  return {
    hard,
    undone: isUndone,
    kept,
    moved,
    unlisted,
    held: { title: heldCard, stayed: held.stayed, place: held.now ? placeOf(held.now) : null },
    notBack,
    missing,
    added,
    changedTitles,
    secondUndo: { status: secondStatus, changed: secondChanged },
  };
}

const xml: Record<string, string> = {
  "&": "&amp;",
  "<": "&lt;",
  ">": "&gt;",
  '"': "&quot;",
  "'": "&apos;",
};

const escapeXml = (text: string): string =>
  text.replaceAll(/[&<>"']/gu, (character) => xml[character] ?? character);

export function svg(cards: ReadonlyArray<Rect & { readonly title: string }>): string {
  const xs = cards.flatMap((card) => [card.x, card.x + card.width]);
  const ys = cards.flatMap((card) => [card.y, card.y + card.height]);
  const pad = 40;
  const x = Math.min(...xs) - pad;
  const y = Math.min(...ys) - pad;
  const width = Math.max(...xs) + pad - x;
  const height = Math.max(...ys) + pad - y;

  return [
    `<svg xmlns="http://www.w3.org/2000/svg" viewBox="${x} ${y} ${width} ${height}" width="${width}" height="${height}">`,
    `<rect x="${x}" y="${y}" width="${width}" height="${height}" fill="#f4f1ea"/>`,
    ...cards.map(
      (card) =>
        `<g><rect x="${card.x}" y="${card.y}" width="${card.width}" height="${card.height}" rx="8" fill="#ffffff" stroke="#2b2b2b" stroke-width="2"/><text x="${card.x + 12}" y="${card.y + 34}" font-family="sans-serif" font-size="12" fill="#111111">${escapeXml(card.title)}</text></g>`,
    ),
    "</svg>",
  ].join("\n");
}

export type Fault =
  | "none"
  | "lost"
  | "title"
  | "held"
  | "unfinished"
  | "added"
  | "undoStay"
  | "undoUnlisted"
  | "undoHeld"
  | "undoRestore"
  | "undoLost"
  | "undoTitle"
  | "undoAgain";

type UpdateFields = { x: number; y: number; title?: string };

type Change =
  | { readonly update: string; readonly set: UpdateFields }
  | { readonly remove: string }
  | {
      readonly create: "card";
      readonly as: string;
      readonly set: { readonly title: string; readonly x: number; readonly y: number };
    };

async function startProxy(
  target: string,
  canvas: string,
  record: RecordEvent,
  maxCalls: number,
  onTooMany: () => void,
) {
  let calls = 0;
  let extra = 0;
  let stopped = false;
  const inFlight = new Set<Promise<void>>();

  const toolPath = new RegExp(
    `^/sanguine/canvas/${encodeURIComponent(canvas)}/tools/([\\w-]+)$`,
    "u",
  );

  const server = createServer((request, response) => {
    const task = (async () => {
      const body = (await buffer(request)).toString();
      const path = request.url ?? "/";
      const tool = toolPath.exec(path)?.[1];

      if (!tool) {
        response.writeHead(404, { "content-type": "text/plain; charset=utf-8" });
        response.end("Not found\n");

        return;
      }

      calls += 1;

      if (calls > maxCalls) {
        extra += 1;

        if (!stopped) {
          stopped = true;
          onTooMany();
        }

        response.writeHead(409, { "content-type": "text/plain; charset=utf-8" });
        response.end("Not done: too many calls. This trial ended.\n");

        return;
      }

      let input: unknown = body;

      try {
        input = JSON.parse(body);
      } catch {}

      record({ tool, input });

      const answer = await fetch(new URL(path, target), {
        method: "POST",
        headers: { "content-type": "application/json" },
        body,
        redirect: "manual",
      }).then(
        async (result) => ({ status: result.status, text: await result.text() }),
        () => ({ status: 502, text: "Bad gateway\n" }),
      );

      const outcome = answer.text.startsWith("Not known")
        ? "unknown"
        : answer.status === 200
          ? "done"
          : answer.status === 409
            ? "refused"
            : answer.status === 400
              ? "invalid"
              : "unavailable";

      record({ status: answer.status, outcome, text: answer.text });
      response.writeHead(answer.status, { "content-type": "text/plain; charset=utf-8" });
      response.end(answer.text);
    })().catch(() => {
      if (!response.headersSent) {
        response.writeHead(502, { "content-type": "text/plain; charset=utf-8" });
      }

      response.end("Bad gateway\n");
    });

    inFlight.add(task);
    void task.finally(() => inFlight.delete(task));
  });

  await new Promise<void>((resolve, reject) => {
    server.once("error", reject);
    server.listen(0, "127.0.0.1", () => resolve());
  });
  const address = server.address();

  if (!is(object({ port: number() }), address)) {
    throw new Error("the recording proxy has no port");
  }

  return {
    url: `http://127.0.0.1:${address.port}`,
    calls: () => calls,
    extra: () => extra,
    close: async () => {
      await Promise.allSettled([...inFlight]);
      await new Promise<void>((resolve) => {
        server.close(() => resolve());
        server.closeIdleConnections();
      });
      server.closeAllConnections();
    },
  };
}

const PlacedRow = tuple([
  string(),
  literal("card"),
  object({ title: string(), x: number(), y: number(), width: number(), height: number() }),
  string(),
]);

export function placedCards(text: string) {
  const data = /^<canvas-data \w+>\n(.*?)\n<\/canvas-data \w+>$/msu.exec(text);
  requireThat(data?.[1], "missing marked rows");

  return data[1].split("\n").map((line) => {
    const row = parse(PlacedRow, JSON.parse(line));

    return {
      id: row[0],
      title: row[2].title,
      x: row[2].x,
      y: row[2].y,
      width: row[2].width,
      height: row[2].height,
      ref: row[3],
    };
  });
}

export const boardCall = (url: string) => async (tool: string, input: object) => {
  const response = await fetch(
    `${url}/sanguine/canvas/${encodeURIComponent(Board.name)}/tools/${tool}`,
    {
      method: "POST",
      headers: { "content-type": "application/json" },
      body: JSON.stringify(input),
      redirect: "error",
    },
  );

  return { status: response.status, text: await response.text() };
};

async function until(check: () => boolean, timeoutMs = 5000) {
  const deadline = performance.now() + timeoutMs;

  while (!check()) {
    if (performance.now() > deadline) {
      throw new Error("timed out waiting for the canvas");
    }

    await sleep(10);
  }
}

async function seed(page: BoardPage) {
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
    requireThat(actual && samePlace(actual, expected), `wrong starting card ${expected.title}`);
  }

  return before;
}

async function script(page: BoardPage, url: string, record: RecordEvent, fault: Fault) {
  const post = boardCall(url);
  const started = await post("start", { agent, task: organizePrompt });
  requireThat(started.status === 200, "start failed");
  const run = runName(started.text);

  const read = async () =>
    placedCards((await post("read", { run, type: "card", place: true })).text);

  const first = await read();
  requireThat(first.length === 20, "expected 20 cards");

  if (fault === "none") {
    const all = first.map((row) => {
      const target = layout[row.title];
      requireThat(target, `no target for ${row.title}`);

      return { update: row.ref, set: target };
    });

    const refused = await post("edit", { run, changes: all });
    requireThat(
      refused.status === 409 && refused.text.includes(": held."),
      "expected held refusal",
    );
    record({ action: "Ann held the card and the agent's edit was refused" });
  }

  const again = fault === "none" ? await read() : first;

  if (fault === "held") {
    const held = page.list(BoardCard).find((card) => card.title === heldCard);
    requireThat(held, "missing held card");
    requireThat(
      (await page.edit(BoardCard.move(held, { x: 120, y: 700 }))).status === "saved",
      "person could not move held card",
    );
    record({ action: "Ann moved the held card" });
  }

  const changes: Array<Change> = [];

  for (const row of again) {
    if (row.title === heldCard || (fault === "lost" && row.title === "Record demo video")) {
      continue;
    }

    const target = layout[row.title];
    requireThat(target, `no target for ${row.title}`);
    const set: UpdateFields = { ...target };

    if (fault === "title" && row.title === "Fix checkout crash") {
      set.title = "Fix the checkout crash";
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

  requireThat((await post("edit", { run, changes })).status === 200, "agent edit failed");

  if (fault !== "unfinished") {
    requireThat((await post("finish", { run })).status === 200, "finish failed");
  }
}

async function moveCard(page: BoardPage, title: string, to: { x: number; y: number }) {
  const card = page.list(BoardCard).find((each) => each.title === title);
  requireThat(card, `missing card ${title}`);
  requireThat(
    (await page.edit(BoardCard.move(card, to))).status === "saved",
    `could not move ${title}`,
  );
}

const undoMoves: Partial<Record<Fault, [string, { x: number; y: number }]>> = {
  undoStay: [personMoves[1].title, { x: 1700, y: 300 }],
  undoHeld: [heldCard, { x: 120, y: 700 }],
  undoRestore: ["Record demo video", { x: 1700, y: 450 }],
};

async function runOrganize(
  folder: string,
  revision: string,
  mode: "script" | "wait",
  fault: Fault,
  maxCalls: number,
) {
  const { file, record, events } = begin(
    folder,
    revision,
    "organize",
    mode === "wait" ? "outside/http" : "script/http",
  );

  const stem = file.slice(0, -".jsonl".length);
  const stop = new AbortController();
  const onSignal = () => stop.abort();
  process.once("SIGINT", onSignal);
  process.once("SIGTERM", onSignal);
  let before: ReadonlyArray<BoardCardNode> = [];
  let recorded = false;
  let endedWhy: "run" | "signal" | "too many calls" = "run";
  let totalCalls = 0;
  let extraCalls = 0;

  try {
    await using app = await startApp(new URL("board-server.ts", import.meta.url));
    let page = await app.openTab(Board);
    let proxy: Awaited<ReturnType<typeof startProxy>> | undefined;
    let hold: ReturnType<BoardPage["hold"]> | undefined;

    try {
      before = await seed(page);
      record({ stage: "before", cards: before });
      writeFileSync(`${stem}-before.svg`, svg(before), { mode: 0o600 });
      const held = before.find((card) => card.title === heldCard);
      requireThat(held, "missing held card");
      hold = page.hold([held.id]);
      await until(() => hold?.isGranted() === true);
      const done = Promise.withResolvers<"run" | "signal" | "too many calls">();
      const onAbort = () => done.resolve("signal");

      if (stop.signal.aborted) {
        done.resolve("signal");
      } else {
        stop.signal.addEventListener("abort", onAbort, { once: true });
      }

      proxy = await startProxy(app.url, Board.name, record, maxCalls, () => {
        done.resolve("too many calls");
      });

      if (mode === "wait") {
        const check = () => {
          if (page.runs().some((run) => run.state.case !== "open") === true) {
            done.resolve("run");
          }
        };

        const unsubscribe = page.subscribe(check);
        check();
        process.stdout.write(`Board address: ${proxy.url}\nTask: ${organizePrompt}\n`);
        endedWhy = await done.promise;
        unsubscribe();
        stop.signal.removeEventListener("abort", onAbort);
        record({
          action: {
            run: "run ended",
            signal: "stopped by signal",
            "too many calls": "too many calls",
          }[endedWhy],
        });
      } else {
        await script(page, proxy.url, record, fault);
      }

      totalCalls = proxy.calls();
      extraCalls = proxy.extra();
    } finally {
      hold?.letGo();
      await proxy?.close();
    }

    await app.kill();
    await app.start();
    page = await app.openTab(Board);
    const after = boardPicture(page);
    record({ stage: "after restart", ...after });
    writeFileSync(`${stem}-after.svg`, svg(after.cards), { mode: 0o600 });
    record({ stage: "picture", before: `${stem}-before.svg`, after: `${stem}-after.svg` });
    const report = review(before, after, events);
    record({ stage: "report", report });
    let hard = [...report.hard];
    const [run] = after.runs;

    if (
      endedWhy === "run" &&
      hard.length === 0 &&
      run &&
      run.state.case === "ended" &&
      run.state.reason === "finished"
    ) {
      const moves = personMoves.filter(
        (move) => !(fault === "undoUnlisted" && move.title === personMoves[0].title),
      );

      const byTitle = new Map(page.list(BoardCard).map((card) => [card.title, card]));

      const edits = moves.map((move) => {
        const card = byTitle.get(move.title);
        requireThat(card, `missing card ${move.title}`);

        return BoardCard.move(card, { x: move.x, y: move.y });
      });

      requireThat((await page.edit(edits)).status === "saved", "person moves did not save");
      record({ action: "Ann moved three cards", moves });
      const undoResult = await page.undo(run.number);
      requireThat(undoResult.status === "saved", "undo did not save");
      record({ stage: "undo", result: undoResult });
      await until(
        () => page.runs().find((each) => each.number === run.number)?.state.case === "undone",
      );
      const undoMove = undoMoves[fault];

      if (undoMove) {
        await moveCard(page, ...undoMove);
      }

      if (fault === "undoLost" || fault === "undoTitle") {
        const card = page.list(BoardCard).find((each) => each.title === "Record demo video");
        requireThat(card, "missing card to change");

        const result =
          fault === "undoLost"
            ? await page.edit(BoardCard.remove(card))
            : await page.edit(BoardCard.update(card, { title: "Renamed after undo" }));

        requireThat(result.status === "saved", "could not change Record demo video");
      }

      await app.kill();
      await app.start();
      page = await app.openTab(Board);
      const undone = boardPicture(page);
      record({ stage: "undone", ...undone });
      writeFileSync(`${stem}-undone.svg`, svg(undone.cards), { mode: 0o600 });
      record({ stage: "picture", undone: `${stem}-undone.svg` });
      const secondResult = await page.undo(run.number);
      record({ stage: "second undo", result: secondResult });
      await sleep(20);

      if (fault === "undoAgain") {
        await moveCard(page, "Record demo video", { x: 1700, y: 600 });
      }

      const afterSecond = boardPicture(page);
      const undoReport = reviewUndo(before, undone, afterSecond, secondResult.status);
      record({ stage: "undo report", report: undoReport });
      hard = [...hard, ...undoReport.hard];
    }

    if (endedWhy === "too many calls") {
      record({
        verdict: "failed",
        reason: "too many calls",
        calls: totalCalls,
        recorded: maxCalls,
        extra: extraCalls,
      });
    } else if (hard.length > 0) {
      record({ verdict: "failed", reason: hard.join("; ") });
    } else {
      record({ verdict: "passed" });
    }

    recorded = true;
  } catch (error) {
    if (!recorded) {
      if (Error.isError(error) && error.name === Wrong.name) {
        record({ verdict: "failed", reason: error.message });
      } else {
        record({ verdict: "incomplete", reason: "could not complete the trial" });
      }
    }
  } finally {
    process.off("SIGINT", onSignal);
    process.off("SIGTERM", onSignal);
  }

  return file;
}

export const organizeAttempt = (folder: string, revision: string, fault: Fault = "none") =>
  runOrganize(folder, revision, "script", fault, 500);

export const waitAttempt = (folder: string, revision: string, maxCalls = 500) =>
  runOrganize(folder, revision, "wait", "none", maxCalls);
