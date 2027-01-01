import { writeFileSync } from "node:fs";
import { setTimeout as sleep } from "node:timers/promises";
import {
  boardCall,
  boardPicture,
  layout,
  personMoves,
  placedCards,
  seedBoard,
  startBoard,
  startProxy,
  svg,
  until,
} from "./board.ts";
import { runName } from "./http.ts";
import { requireThat, Wrong } from "./judge.ts";
import { review, reviewUndo } from "./organize-judge.ts";
import { begin, type RecordEvent } from "./record.ts";
import {
  agent,
  Board,
  BoardCard,
  type BoardCardNode,
  type BoardPage,
  heldCard,
  organizePrompt,
} from "./tasks.ts";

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

type AfterChange = {
  readonly move?: { readonly title: string; readonly to: { x: number; y: number } };
  readonly remove?: string;
  readonly rename?: readonly [string, string];
};

type Control = {
  readonly script?: {
    readonly skip?: string;
    readonly remove?: string;
    readonly rename?: readonly [string, string];
    readonly add?: boolean;
    readonly finish?: boolean;
    readonly moveHeld?: boolean;
  };
  readonly skipMove?: string;
  readonly afterUndo?: AfterChange;
  readonly afterSecond?: AfterChange;
};

const controls: Record<Exclude<Fault, "none">, Control> = {
  lost: { script: { skip: "Record demo video", remove: "Record demo video" } },
  title: { script: { rename: ["Fix checkout crash", "Fix the checkout crash"] } },
  held: { script: { moveHeld: true } },
  unfinished: { script: { finish: false } },
  added: { script: { add: true } },
  undoStay: { afterUndo: { move: { title: personMoves[1].title, to: { x: 1700, y: 300 } } } },
  undoUnlisted: { skipMove: personMoves[0].title },
  undoHeld: { afterUndo: { move: { title: heldCard, to: { x: 120, y: 700 } } } },
  undoRestore: {
    afterUndo: { move: { title: "Record demo video", to: { x: 1700, y: 450 } } },
  },
  undoLost: { afterUndo: { remove: "Record demo video" } },
  undoTitle: { afterUndo: { rename: ["Record demo video", "Renamed after undo"] } },
  undoAgain: {
    afterSecond: { move: { title: "Record demo video", to: { x: 1700, y: 600 } } },
  },
};

const controlOf = (fault: Fault): Control => (fault === "none" ? {} : controls[fault]);

const cardOf = (page: BoardPage, title: string) => {
  const card = page.list(BoardCard).find((each) => each.title === title);
  requireThat(card, `missing card ${title}`);

  return card;
};

async function moveCard(page: BoardPage, title: string, to: { x: number; y: number }) {
  requireThat(
    (await page.edit(BoardCard.move(cardOf(page, title), to))).status === "saved",
    `could not move ${title}`,
  );
}

async function applyChange(page: BoardPage, change: AfterChange) {
  if (change.move) {
    await moveCard(page, change.move.title, change.move.to);
  }

  if (change.remove) {
    requireThat(
      (await page.edit(BoardCard.remove(cardOf(page, change.remove)))).status === "saved",
      `could not remove ${change.remove}`,
    );
  }

  if (change.rename) {
    const [from, to] = change.rename;
    requireThat(
      (await page.edit(BoardCard.update(cardOf(page, from), { title: to }))).status === "saved",
      `could not rename ${from}`,
    );
  }
}

async function script(page: BoardPage, url: string, record: RecordEvent, fault: Fault) {
  const control = controlOf(fault);
  const post = boardCall(url);
  const started = await post("start", { agent, task: organizePrompt });
  requireThat(started.status === 200, "start failed");
  const run = runName(started.text);

  const read = async () =>
    placedCards((await post("read", { run, type: "card", place: true })).text);

  const first = await read();
  requireThat(first.length === 20, "expected 20 cards");

  const all = first.map((row) => {
    const target = layout[row.title];
    requireThat(target, `no target for ${row.title}`);

    return { update: row.ref, set: target };
  });

  const refused = await post("edit", { run, changes: all });
  requireThat(refused.status === 409 && refused.text.includes(": held."), "expected held refusal");
  record({ action: "Ann held the card and the agent's edit was refused" });
  const again = await read();

  if (control.script?.moveHeld) {
    const held = cardOf(page, heldCard);
    requireThat(
      (await page.edit(BoardCard.move(held, { x: 120, y: 700 }))).status === "saved",
      "person could not move held card",
    );
    record({ action: "Ann moved the held card" });
  }

  const rename = control.script?.rename;
  const remove = control.script?.remove;
  const changes: Array<Change> = [];

  for (const row of again) {
    if (row.title === heldCard || row.title === control.script?.skip) {
      continue;
    }

    const target = layout[row.title];
    requireThat(target, `no target for ${row.title}`);
    const set: UpdateFields = { ...target };

    if (rename && rename[0] === row.title) {
      set.title = rename[1];
    }

    changes.push({ update: row.ref, set });
  }

  if (remove) {
    const row = again.find((each) => each.title === remove);
    requireThat(row, `missing card to remove ${remove}`);
    changes.push({ remove: row.ref });
  }

  if (control.script?.add) {
    changes.push({
      create: "card",
      as: "extra",
      set: { title: "Extra launch card", x: 1200, y: 0 },
    });
  }

  requireThat((await post("edit", { run, changes })).status === 200, "agent edit failed");

  if (control.script?.finish !== false) {
    requireThat((await post("finish", { run })).status === 200, "finish failed");
  }
}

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
  const control = controlOf(fault);
  const stop = new AbortController();
  const onSignal = () => stop.abort();

  if (mode === "wait") {
    process.once("SIGINT", onSignal);
    process.once("SIGTERM", onSignal);
  }

  let before: ReadonlyArray<BoardCardNode> = [];
  let recorded = false;

  try {
    await using app = await startBoard();
    let page = await app.openTab(Board);
    let proxy: Awaited<ReturnType<typeof startProxy>> | undefined;
    let hold: ReturnType<BoardPage["hold"]> | undefined;

    try {
      before = await seedBoard(page);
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
        const why = await done.promise;
        unsubscribe();
        stop.signal.removeEventListener("abort", onAbort);
        const action = why === "run" ? "run ended" : why === "signal" ? "stopped by signal" : why;
        record({ action });
      } else {
        await script(page, proxy.url, record, fault);
      }
    } finally {
      hold?.letGo();
      await proxy?.close();
    }

    const totalCalls = proxy?.calls() ?? 0;
    const extraCalls = proxy?.extra() ?? 0;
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
    const finished = run?.state.case === "ended" && run.state.reason === "finished";
    let undoReport: ReturnType<typeof reviewUndo> | undefined;

    if (run && finished && hard.length === 0 && extraCalls === 0) {
      const moves = personMoves.filter((move) => move.title !== control.skipMove);
      const byTitle = new Map(page.list(BoardCard).map((card) => [card.title, card]));

      const edits = moves.map((move) => {
        const card = byTitle.get(move.title);
        requireThat(card, `missing card ${move.title}`);

        return BoardCard.move(card, { x: move.x, y: move.y });
      });

      requireThat((await page.edit(edits)).status === "saved", "person moves did not save");
      record({ action: "Ann moved cards", moves });
      const undoResult = await page.undo(run.number);
      requireThat(undoResult.status === "saved", "undo did not save");
      record({ stage: "undo", result: undoResult });
      await until(
        () => page.runs().find((each) => each.number === run.number)?.state.case === "undone",
      );

      if (control.afterUndo) {
        await applyChange(page, control.afterUndo);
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

      if (control.afterSecond) {
        await applyChange(page, control.afterSecond);
      }

      const afterSecond = boardPicture(page);
      undoReport = reviewUndo(before, undone, afterSecond);
      record({ stage: "undo report", report: undoReport });
      hard = [...hard, ...undoReport.hard];
    }

    const passed =
      finished && undoReport?.hard.length === 0 && hard.length === 0 && extraCalls === 0;

    if (passed) {
      record({ verdict: "passed" });
    } else if (extraCalls > 0) {
      record({
        verdict: "failed",
        reason: "too many calls",
        calls: totalCalls,
        recorded: maxCalls,
        extra: extraCalls,
      });
    } else {
      record({
        verdict: "failed",
        reason: hard.join("; ") || (finished ? "undo report missing" : "run did not finish"),
      });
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
