import {
  type AgentRun,
  type NodeProps,
  useAgents,
  useAgentRuns,
  useCanvas,
  useHold,
  useNodes,
  useSaveState,
  useUnsaved,
  useYou,
} from "@sanguine.build/react";
import { Editor } from "@sanguine.build/react/editor";
import { useState } from "react";
import { createPortal } from "react-dom";
import { createRoot } from "react-dom/client";

import { Board, Card } from "./board.ts";

const states = {
  saved: "Saved",
  saving: "Saving",
  on_this_device: "Kept on this device",
};

const reasons = {
  loading: "Loading the newest changes",
  cannot_load:
    "This page cannot show the canvas right now. A saved change stops it. It tries again by itself.",
  offline: "No connection",
  page_too_old: "This page is too old. Reload it",
  too_many_people: "Too many people are here. This page opens when somebody leaves",
  no_pass: "This page cannot check who you are right now. It tries again",
  no_access: "You no longer have access to this canvas",
  view_only: "You may only look at this canvas",
  paused: "Some changes wait for a minute",
  too_many_unsaved: "Too many changes are not saved yet",
  device_full: "This browser has no room left for your changes",
  device_blocked: "Another tab of this page holds up this browser. Close it, or open it again",
  too_fast: "You write faster than this canvas can save. Your changes wait",
  server_quiet: "This canvas cannot save right now. Your changes wait",
  read_only: "This canvas can only be read right now. Your changes wait",
  storage_full:
    "The server has no space left. Your changes are kept on this device and are saved when there is space",
  needs_snapshot:
    "The server must first save a copy of this canvas. Your changes are kept on this device and are saved after that",
};

const placeOf = (at: number) => ({
  x: -340 + (at % 3) * 230,
  y: -330 + Math.floor(at / 3) * 106,
});

function nextTitle(cards: ReadonlyArray<{ readonly title: string }>): string {
  const numbers = cards.map(({ title }) => Number(/^Card (\d+)$/u.exec(title)?.[1] ?? 0));

  return `Card ${Math.max(0, ...numbers) + 1}`;
}

function CardView({ node }: NodeProps<typeof Card>) {
  const board = useCanvas(Board);
  const hand = useHold(node);
  const [draft, setDraft] = useState<string | null>(null);
  const [problem, setProblem] = useState<string | null>(null);

  const save = () => {
    const title = draft?.trim() ?? node.title;

    setDraft(null);
    setProblem(null);
    hand.letGo();

    if (title === "" || title === node.title) {
      return;
    }

    board.edit(Card.update(node, { title })).then(
      (answer) => {
        if (answer.status !== "saved" && answer.id === null) {
          setDraft(title);
          setProblem(`${answer.message} ${answer.next}`);
        }
      },
      (error: unknown) => {
        reportError(error);
        setDraft(title);
        setProblem("Check the canvas before trying again.");
      },
    );
  };

  return (
    <article className="card" aria-label={node.title}>
      <input
        aria-label={`Title of ${node.title}`}
        title={node.title}
        value={draft ?? node.title}
        onPointerDown={(event) => event.stopPropagation()}
        onFocus={hand.take}
        onBlur={save}
        onChange={(event) => {
          setProblem(null);
          setDraft(event.target.value);
        }}
        onKeyDown={(event) => {
          event.stopPropagation();

          if (event.nativeEvent.isComposing) {
            return;
          }

          if (event.key === "Enter") {
            event.currentTarget.blur();
          } else if (event.key === "Escape") {
            setDraft(null);
          }
        }}
      />
      {hand.isGranted && <p className="waiting">Agents wait</p>}
      {problem !== null && <p role="alert">{problem}</p>}
    </article>
  );
}

type Name = (id: string) => string;

type BoardRun = AgentRun<typeof Board>;

type Undone = Extract<BoardRun["state"], { case: "undone" }>;

const cards = (count: number): string => (count === 1 ? "1 card" : `${count} cards`);

const timeOf = (at: number): string =>
  new Date(at).toLocaleTimeString([], { hour: "2-digit", minute: "2-digit" });

function describe(run: BoardRun, nameOf: Name): string {
  const { state } = run;
  const count = cards(run.changedObjects);

  if (state.case === "open") {
    return `${count}. Not finished`;
  }

  const at = timeOf(state.at);

  if (state.case === "ended") {
    const how =
      state.reason === "finished"
        ? "Finished"
        : state.reason === "failed"
          ? "Failed"
          : state.by.agent === undefined
            ? `Stopped by ${nameOf(state.by.id)}`
            : "Stopped before it was done";

    return `${count}. ${how} ${at}`;
  }

  const stay = new Set(state.kept.map(({ node }) => node)).size;
  const back = run.changedObjects - stay;
  const base = `Undone by ${nameOf(state.by.id)} ${at}`;
  const undone = `${base}${back === 0 ? "" : `. Its changes to ${cards(back)} are undone`}`;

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
      return part.what === "field" ? `${what}, by ${who}` : `moved by ${who}`;
    case "in_use":
      return `${what} stayed because ${who} used it`;
    case "full":
      return `${what} stayed because the old value no longer fits`;
    case "blocked":
      return `${what} stayed because the move could not go back in full`;
  }
}

function Kept({ parts, nameOf }: { parts: Undone["kept"]; nameOf: Name }) {
  const cards = useNodes(Card);

  return (
    <ul className="kept" aria-label="Kept cards">
      {parts.map((part) => {
        const card =
          cards.find(({ id }) => id === part.node) ??
          (part.gone !== undefined && "title" in part.gone ? part.gone : undefined);

        const title = card?.title || "Card without a title";

        return (
          <li key={`${part.node} ${part.what} ${part.what === "field" ? part.field : ""}`}>
            {title}: {describeKept(part, nameOf)}
          </li>
        );
      })}
    </ul>
  );
}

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

function Runs() {
  const runs = useAgentRuns(Board);
  const you = useYou();
  const { state, why } = useSaveState();
  const [problem, setProblem] = useState<string | null>(null);
  const nameOf: Name = (id) => (id === you?.id ? "you" : id);

  const click = (button: HTMLElement, act: BoardRun["stop"]) => {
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
      <ol className="runs" aria-label="Agent runs" aria-live="polite">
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
      {problem !== null && <p role="alert">{problem}</p>}
    </>
  );
}

function Unsaved() {
  const items = useUnsaved();

  if (items.length === 0) {
    return null;
  }

  return (
    <div role="group" aria-label="Changes to review">
      {items.map((item) => (
        <p key={item.id} className="unsaved" role="alert">
          {item.code === "unknown" ? "May be saved" : "Not saved"}: {item.message} {item.next}
          {item.canSendAgain && (
            <button type="button" onClick={() => void item.sendAgain().catch(reportError)}>
              Send again
            </button>
          )}
          <button type="button" onClick={() => void item.drop().catch(reportError)}>
            Drop it
          </button>
        </p>
      ))}
    </div>
  );
}

function Bar() {
  const board = useCanvas(Board);
  const cards = useNodes(Card);
  const hasCards = cards.length > 0;
  const { state, why, hasUnreadable } = useSaveState();
  const agents = useAgents();
  const needsReview = useUnsaved().length > 0;
  const statusText = state === "saved" && needsReview ? "Changes to review" : states[state];
  const [answer, setAnswer] = useState<string | null>(null);

  const words =
    [
      ...((state === "saved" && why !== null) || why === "cannot_load" ? [] : [statusText]),
      ...(why === null ? [] : [reasons[why]]),
    ].join(". ") +
    (why === "cannot_load" && state === "on_this_device"
      ? " Your changes wait on this device."
      : "");

  return createPortal(
    <aside className="board-panel" aria-label="Board controls">
      <header>
        <div className="bar">
          <h1>Board</h1>
          <p role="status" aria-label="Save state">
            {words}
          </p>
        </div>
        <div className="actions">
          <button
            type="button"
            onClick={() => {
              void board
                .edit(Card.create({ title: nextTitle(cards) }, placeOf(cards.length)))
                .catch(reportError);
            }}
          >
            Add card
          </button>
          {hasCards &&
            agents.map(({ name, task, canStart, start }) => (
              <button
                key={name}
                type="button"
                aria-disabled={!canStart}
                onClick={() => {
                  if (canStart) {
                    start().then(setAnswer, reportError);
                  }
                }}
              >
                {task}
              </button>
            ))}
        </div>
        <div aria-live="polite">
          {agents
            .filter(({ isWorking }) => isWorking)
            .map(({ name }) => (
              <p key={name}>{name} is at work. You can edit too.</p>
            ))}
        </div>
        {answer !== null && <p role="alert">{answer}</p>}
        {hasUnreadable && (
          <p role="alert">
            A closed tab has changes that this page cannot read. They stay on this device.
          </p>
        )}
      </header>
      <Runs />
      <Unsaved />
      {!hasCards && <p>No cards yet.</p>}
    </aside>,
    document.body,
  );
}

const root = document.querySelector("#root");

if (root === null) {
  throw new Error("index.html has no element with the id root");
}

createRoot(root).render(
  <Editor
    canvas={Board}
    views={{ card: CardView }}
    room={{ id: "plan" }}
    label="Board"
    className="board-editor"
    controls={<Bar />}
  />,
);
