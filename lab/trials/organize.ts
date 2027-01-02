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
import { CouldNotRun } from "../../tools/exit.ts";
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

type Change = {
  readonly update: string;
  readonly set: { readonly x: number; readonly y: number };
};

async function script(url: string, record: RecordEvent) {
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
  const changes: Array<Change> = [];

  for (const row of again) {
    if (row.title === heldCard) {
      continue;
    }

    const target = layout[row.title];
    requireThat(target, `no target for ${row.title}`);
    changes.push({ update: row.ref, set: target });
  }

  requireThat((await post("edit", { run, changes })).status === 200, "agent edit failed");
  requireThat((await post("finish", { run })).status === 200, "finish failed");
}

async function runOrganize(
  folder: string,
  revision: string,
  mode: "script" | "wait",
  maxCalls: number,
  waitMs = 3_600_000,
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

  if (mode === "wait") {
    process.once("SIGINT", onSignal);
    process.once("SIGTERM", onSignal);
  }

  let before: ReadonlyArray<BoardCardNode> = [];
  let recorded = false;
  let isLate = false;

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
      const done = Promise.withResolvers<"run" | "signal" | "too many calls" | "time is up">();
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

        const timer = setTimeout(() => done.resolve("time is up"), waitMs);
        const unsubscribe = page.subscribe(check);
        check();
        process.stdout.write(`Board address: ${proxy.url}\nTask: ${organizePrompt}\n`);
        const why = await done.promise;
        clearTimeout(timer);
        unsubscribe();
        stop.signal.removeEventListener("abort", onAbort);
        const action = why === "run" ? "run ended" : why === "signal" ? "stopped by signal" : why;
        record({ action });
        isLate = why === "time is up";
      } else {
        await script(proxy.url, record);
      }
    } finally {
      hold?.letGo();
      await proxy?.close();
    }

    const totalCalls = proxy?.calls() ?? 0;
    const extraCalls = proxy?.extra() ?? 0;

    if (isLate && totalCalls === 0) {
      throw new CouldNotRun("nobody came");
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
    const finished = run?.state.case === "ended" && run.state.reason === "finished";
    let undoReport: ReturnType<typeof reviewUndo> | undefined;

    if (run && finished && hard.length === 0 && extraCalls === 0) {
      const byTitle = new Map(page.list(BoardCard).map((card) => [card.title, card]));

      const edits = personMoves.map((move) => {
        const card = byTitle.get(move.title);
        requireThat(card, `missing card ${move.title}`);

        return BoardCard.move(card, { x: move.x, y: move.y });
      });

      requireThat((await page.edit(edits)).status === "saved", "person moves did not save");
      record({ action: "Ann moved cards", moves: personMoves });
      const undoResult = await page.undo(run.number);
      requireThat(undoResult.status === "saved", "undo did not save");
      record({ stage: "undo", result: undoResult });
      await until(
        () => page.runs().find((each) => each.number === run.number)?.state.case === "undone",
      );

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
        const isKnown = Error.isError(error) && error.name === CouldNotRun.name;
        const reason = isKnown ? error.message : "could not complete the trial";
        record({ verdict: "incomplete", reason });
      }
    }
  } finally {
    process.off("SIGINT", onSignal);
    process.off("SIGTERM", onSignal);
  }

  return file;
}

export const organizeAttempt = (folder: string, revision: string) =>
  runOrganize(folder, revision, "script", 500);

export const waitAttempt = (folder: string, revision: string, maxCalls = 500, waitMs?: number) =>
  runOrganize(folder, revision, "wait", maxCalls, waitMs);
