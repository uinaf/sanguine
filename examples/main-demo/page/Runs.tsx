import { type AgentRun, useAgentRuns, useNodes, useSaveState, useYou } from "@sanguine.build/react";
import { useState } from "react";

import { Plan, Task } from "../plan.ts";

type Name = (id: string) => string;

type TaskRun = AgentRun<typeof Plan>;

type Undone = Extract<TaskRun["state"], { case: "undone" }>;

const waitingWords = {
  offline: { stop: "Not stopped yet. No connection", undo: "Not undone yet. No connection" },
  sent: { stop: "Stopping", undo: "Undoing" },
};

const cards = (count: number): string => (count === 1 ? "1 card" : `${count} cards`);

const timeOf = (at: number): string =>
  new Date(at).toLocaleTimeString([], { hour: "2-digit", minute: "2-digit" });

function describe(
  { state, plannedObjects: planned, changedObjects: changed }: TaskRun,
  nameOf: Name,
) {
  const count = planned > 0 ? `${changed} of ${cards(planned)}` : cards(changed);

  if (state.case === "open") {
    return `${count}. Not finished`;
  }

  const by = `by ${nameOf(state.by.id)} ${timeOf(state.at)}`;

  if (state.case === "ended") {
    return state.reason === "finished"
      ? `${count}. Finished ${timeOf(state.at)}`
      : `${count}. Stopped ${by}`;
  }

  const stay = new Set(state.kept.map(({ node }) => node)).size;
  const back = changed - stay;
  const undone = `Undone ${by}. ${cards(back)} ${back === 1 ? "is" : "are"} back`;

  return stay === 0
    ? undone
    : `${undone}. ${stay === 1 ? "1 card stays as it is" : `${stay} cards stay as they are`}:`;
}

function Kept({ parts, nameOf }: { parts: Undone["kept"]; nameOf: Name }) {
  const tasks = useNodes(Task);

  return (
    <ul className="kept">
      {parts.map((part) => {
        const task = tasks.find(({ id }) => id === part.node) ?? part.gone;
        const title = task?.title ?? "Card without a title";

        return part.why === "removed" ? (
          <li key={part.node}>{title}: deleted</li>
        ) : (
          <li key={`${part.node} ${part.field}`}>
            {title}: {part.field} {part.value}, by {nameOf(part.by.id)}
          </li>
        );
      })}
    </ul>
  );
}

/** The work of each agent, newest first, with one click to stop it and one to undo it. */
export function Runs() {
  const runs = useAgentRuns(Plan);
  const you = useYou();
  const { why } = useSaveState();
  const [problem, setProblem] = useState<string | null>(null);
  const nameOf: Name = (id) => (id === you?.id ? "you" : id);

  const click = (act: TaskRun["stop"]) => {
    act().then((answer) => {
      const isListed = answer.status === "saved" || answer.id !== null;

      setProblem(isListed ? null : `${answer.message} ${answer.next}`);
    }, reportError);
  };

  if (runs.length === 0) {
    return null;
  }

  return (
    <>
      <ol className="runs">
        {runs.map((run) => (
          <li key={run.number}>
            <span>
              {run.agent}, for {nameOf(run.person)}: {run.name}. {describe(run, nameOf)}
            </span>
            {run.canStop && (
              <button type="button" onClick={() => click(run.stop)}>
                Stop
              </button>
            )}
            {run.canUndo && (
              <button type="button" onClick={() => click(run.undo)}>
                Undo
              </button>
            )}
            {run.waiting !== null && (
              <span>
                {
                  waitingWords[why === "offline" || why === "too_many_people" ? "offline" : "sent"][
                    run.waiting
                  ]
                }
              </span>
            )}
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
