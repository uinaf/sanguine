import { type AgentRun, useAgentRuns, useNodes, useSaveState, useYou } from "@sanguine.build/react";
import { useState } from "react";

import { Plan, Task } from "../plan.ts";

type Name = (id: string) => string;

type TaskRun = AgentRun<typeof Plan>;

type Ended = Extract<TaskRun["state"], { case: "ended" }>;

type Undone = Extract<TaskRun["state"], { case: "undone" }>;

function waitingWords(
  waiting: "stop" | "undo",
  state: ReturnType<typeof useSaveState>["state"],
  why: ReturnType<typeof useSaveState>["why"],
): string {
  if (why === "offline") {
    return waiting === "stop" ? "Not stopped yet. No connection" : "Not undone yet. No connection";
  }

  if (state !== "on_this_device") {
    return waiting === "stop" ? "Stopping" : "Undoing";
  }

  return waiting === "stop"
    ? "Not stopped yet. Kept on this device"
    : "Not undone yet. Kept on this device";
}

const cards = (count: number): string => (count === 1 ? "1 card" : `${count} cards`);

const fields = (count: number): string => (count === 1 ? "1 field" : `${count} fields`);

const changes = (what: string): string =>
  what === "" ? "" : `. Its changes to ${what} are undone`;

const keptChanges = (count: number): string =>
  count === 1 ? "1 change stays as it is" : `${count} changes stay as they are`;

const timeOf = (at: number): string =>
  new Date(at).toLocaleTimeString([], { hour: "2-digit", minute: "2-digit" });

function describeEnd({ reason, by }: Ended, nameOf: Name): string {
  if (reason !== "stopped") {
    return reason === "finished" ? "Finished" : "Failed";
  }

  return by.agent === undefined ? `Stopped by ${nameOf(by.id)}` : "Stopped before it was done";
}

function describe(
  { state, plannedObjects: planned, changedObjects: changed }: TaskRun,
  nameOf: Name,
) {
  const count = planned > 0 ? `${changed} of ${cards(planned)}` : cards(changed);

  if (state.case === "open") {
    return `${count}. Not finished`;
  }

  const at = timeOf(state.at);

  if (state.case === "ended") {
    return `${count}. ${describeEnd(state, nameOf)} ${at}`;
  }

  const stay = new Set(state.kept.map(({ node }) => node)).size;
  const back = changed - stay;
  const byCard = stay === 0 || state.back + state.kept.length === changed;
  const base = `Undone by ${nameOf(state.by.id)} ${at}`;

  if (!byCard) {
    return `${base}${changes(state.back === 0 ? "" : fields(state.back))}. ${keptChanges(state.kept.length)}:`;
  }

  const undone = `${base}${changes(back === 0 ? "" : cards(back))}`;

  return stay === 0
    ? back === 0
      ? `${base}.`
      : undone
    : `${undone}. ${stay === 1 ? "1 card stays as it is" : `${stay} cards stay as they are`}:`;
}

function describeKept(part: Undone["kept"][number], nameOf: Name): string {
  if (part.why === "removed") {
    return "deleted";
  }

  const stays = { node: "new card", place: "place", point: "place" };

  const what =
    part.what === "field"
      ? `${part.field} ${part.value === undefined ? "a value this page cannot read" : String(part.value)}`
      : stays[part.what];

  const who = part.by === undefined ? "somebody" : nameOf(part.by.id);

  switch (part.why) {
    case "held":
      return `${what} stayed because the card was held. You can change it by hand.`;
    case "changed":
      return `${what}, by ${who}`;
    case "in_use":
      return `${what} stayed because ${who} used it`;
    case "full":
      return `${what} stayed because the old value no longer fits`;
    case "blocked":
      return `${what} stayed because the move could not go back in full`;
  }
}

function Kept({ parts, nameOf }: { parts: Undone["kept"]; nameOf: Name }) {
  const tasks = useNodes(Task);

  return (
    <ul className="kept">
      {parts.map((part) => {
        const task = tasks.find(({ id }) => id === part.node) ?? part.gone;
        const title = task?.title || "Card without a title";

        return (
          <li key={`${part.node} ${part.what} ${part.what === "field" ? part.field : ""}`}>
            {title}: {describeKept(part, nameOf)}
          </li>
        );
      })}
    </ul>
  );
}

/**
 * The work of each agent, newest first, with one click to stop it and one to undo it. A screen reader
 * says a new run and how it ended, and not each card on the way.
 */
export function Runs() {
  const runs = useAgentRuns(Plan);
  const you = useYou();
  const { state, why } = useSaveState();
  const [problem, setProblem] = useState<string | null>(null);
  const nameOf: Name = (id) => (id === you?.id ? "you" : id);

  const click = (button: HTMLElement, act: TaskRun["stop"]) => {
    button.closest("li")?.focus();
    act().then(
      (answer) => {
        const isListed = answer.status === "saved" || answer.id !== null;

        setProblem(isListed ? null : `${answer.message} ${answer.next}`);
      },
      (error: unknown) => {
        reportError(error);
        setProblem(Error.isError(error) ? error.message : "This run did not answer.");
      },
    );
  };

  return (
    <>
      <ol className="runs" aria-live="polite">
        {runs.map((run) => (
          <li key={run.number} tabIndex={-1}>
            <span>
              {run.agent}, for {nameOf(run.person)}: {run.name}.{" "}
              {run.state.case === "open" ? (
                <span key="open" aria-live="off">
                  {describe(run, nameOf)}
                </span>
              ) : (
                <span key="over">{describe(run, nameOf)}</span>
              )}
            </span>
            {run.canStop && (
              <button
                type="button"
                aria-label={`Stop: ${run.name} (run ${run.number})`}
                aria-live="off"
                onClick={({ currentTarget }) => click(currentTarget, run.stop)}
              >
                Stop
              </button>
            )}
            {run.canUndo && (
              <button
                type="button"
                aria-label={`Undo: ${run.name} (run ${run.number})`}
                aria-live="off"
                onClick={({ currentTarget }) => click(currentTarget, run.undo)}
              >
                Undo
              </button>
            )}
            {run.whyNoUndo !== null && (
              <span className="why" aria-live="off">
                No undo now. {run.whyNoUndo.message} {run.whyNoUndo.next}
              </span>
            )}
            {run.waiting !== null && <span>{waitingWords(run.waiting, state, why)}</span>}
            {run.state.case === "undone" && <Kept parts={run.state.kept} nameOf={nameOf} />}
          </li>
        ))}
      </ol>
      {runs.some(({ canUndo }) => canUndo) && (
        <p>You cannot take an undo back. Later changes stay.</p>
      )}
      {problem !== null && <p role="alert">{problem}</p>}
    </>
  );
}
