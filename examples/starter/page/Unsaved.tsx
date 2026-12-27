import { type UnsavedWork, useAgentRuns, useNodes, useUnsaved } from "@sanguine.build/react";
import { useState } from "react";

import { Plan, Task } from "../plan.ts";

type Work = UnsavedWork["work"];

type Change = Extract<Work, { kind: "changes" }>["changes"][number];

type Card = { readonly id: string; readonly title: string };

type NamedRun = { readonly number: number; readonly name: string };

const targetOf = (change: Change, cards: ReadonlyArray<Card>): string => {
  const title = cards.find(({ id }) => id === change.node)?.title || change.fields["title"];

  if (title) {
    return `"${title}"`;
  }

  return change.node === "" ? "a card" : `card ${change.node}`;
};

const fieldsOf = (fields: Change["fields"]): string =>
  Object.entries(fields)
    .map(([name, value]) => `${name} ${String(value)}`)
    .join(", ");

function describe(work: Work, cards: ReadonlyArray<Card>, runs: ReadonlyArray<NamedRun>): string {
  if (work.kind !== "changes") {
    const run = runs.find(({ number }) => number === work.run);
    const target = run === undefined ? `run ${work.run}` : `"${run.name}" (run ${work.run})`;

    return work.kind === "stop" ? `the stop of ${target}` : `the undo of ${target}`;
  }

  const { changes } = work;
  const [first] = changes;

  if (changes.length !== 1 || first === undefined) {
    return `${changes.length} changes`;
  }

  const target = targetOf(first, cards);

  if (first.kind === "remove") {
    return `remove ${target}`;
  }

  const fields = fieldsOf(first.fields);

  return fields === "" ? `${first.kind} ${target}` : `${fields} for ${target}`;
}

const lost = " This change is only on this page. It is lost if you close or reload the page.";

/** What the server refused, and what a closed tab could not send. You decide what happens to it. */
export const Unsaved = () => {
  const unsaved = useUnsaved();
  const cards = useNodes(Task);
  const runs = useAgentRuns(Plan);
  const [problem, setProblem] = useState<string | null>(null);

  const click = (button: HTMLElement, act: UnsavedWork["drop"] | UnsavedWork["sendAgain"]) => {
    button.closest<HTMLElement>('[role="group"]')?.focus();
    setProblem(null);
    act().then(
      (answer) => {
        if (answer && answer.status !== "saved" && answer.id === null) {
          setProblem(`${answer.message} ${answer.next}`);
        }
      },
      (error: unknown) => {
        reportError(error);
        setProblem("The action failed. Check the canvas before trying again.");
      },
    );
  };

  return (
    <div role="group" aria-label="Changes to review" tabIndex={-1}>
      {unsaved.map((item) => {
        const { id, work, code, message, next, isOnDevice, canSendAgain, drop, sendAgain } = item;

        const what = describe(work, cards, runs);

        const heading =
          code === "unknown"
            ? "May be saved"
            : code === "other"
              ? "Check this change"
              : "Not saved";

        return (
          <p key={id} className="unsaved" role="alert">
            {heading}: {what}. {message} {next}
            {isOnDevice ? null : lost}
            {canSendAgain && (
              <button
                type="button"
                aria-label={`Send again: ${what}`}
                onClick={({ currentTarget }) => click(currentTarget, sendAgain)}
              >
                Send again
              </button>
            )}
            <button
              type="button"
              aria-label={`Drop it: ${what}`}
              onClick={({ currentTarget }) => click(currentTarget, drop)}
            >
              Drop it
            </button>
          </p>
        );
      })}
      {problem !== null && <p role="alert">{problem}</p>}
    </div>
  );
};
