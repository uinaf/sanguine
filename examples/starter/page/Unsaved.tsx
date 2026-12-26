import { type UnsavedWork, useUnsaved } from "@sanguine.build/react";

function describe(work: UnsavedWork["work"]): string {
  if (work.kind !== "changes") {
    return work.kind === "stop" ? "the stop of an agent" : "the undo of an agent's work";
  }

  const { changes } = work;
  const [first] = changes;

  return changes.length === 1 && first !== undefined
    ? Object.entries(first.fields)
        .map(([name, value]) => `${name} ${value}`)
        .join(", ")
    : `${changes.length} changes`;
}

function click(button: HTMLElement, act: UnsavedWork["drop"] | UnsavedWork["sendAgain"]): void {
  button.closest<HTMLElement>('[role="group"]')?.focus();
  act().catch(reportError);
}

/** What the server refused, and what a closed tab could not send. You decide what happens to it. */
export const Unsaved = () => (
  <div role="group" aria-label="Changes that were not saved" tabIndex={-1}>
    {useUnsaved().map(({ id, work, message, next, canSendAgain, drop, sendAgain }) => (
      <p key={id} className="unsaved" role="alert">
        Not saved: {describe(work)}. {message} {next}
        {canSendAgain && (
          <button
            type="button"
            onClick={({ currentTarget }) => {
              click(currentTarget, sendAgain);
            }}
          >
            Send again
          </button>
        )}
        <button
          type="button"
          onClick={({ currentTarget }) => {
            click(currentTarget, drop);
          }}
        >
          Drop it
        </button>
      </p>
    ))}
  </div>
);
