import { type UnsavedWork, useUnsaved } from "@sanguine.build/react";

function describe({ changes }: UnsavedWork["work"]): string {
  const [first] = changes;

  return changes.length === 1 && first !== undefined
    ? Object.entries(first.fields)
        .map(([name, value]) => `${name} ${value}`)
        .join(", ")
    : `${changes.length} changes`;
}

/** What the server refused, and what a closed tab could not send. You decide what happens to it. */
export const Unsaved = () =>
  useUnsaved().map(({ id, work, message, next, canSendAgain, drop, sendAgain }) => (
    <p key={id} className="unsaved" role="alert">
      Not saved: {describe(work)}. {message} {next}
      {canSendAgain && (
        <button
          type="button"
          onClick={() => {
            sendAgain().catch(reportError);
          }}
        >
          Send again
        </button>
      )}
      <button
        type="button"
        onClick={() => {
          drop().catch(reportError);
        }}
      >
        Drop it
      </button>
    </p>
  ));
