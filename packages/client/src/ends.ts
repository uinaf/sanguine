import type { NodeId } from "@sanguine.build/core/define";
import { type Held, RefusalReason } from "@sanguine.build/proto/v1";

import type { Code, HeldNode } from "./canvas.ts";
import { type Item, runIn } from "./client.ts";

/** How work ended without being saved, in words for a person. */
export type End = (
  | {
      readonly status: "refused";
      readonly code: Code;
      readonly held?: ReadonlyArray<HeldNode>;
    }
  | { readonly status: "undecided"; readonly code: "unknown" | "never_sent" }
) & {
  readonly message: string;
  readonly next: string;
  readonly canSendAgain: boolean;
};

export const isId = (id: string): id is NodeId<never> => id !== "";

export type Refusal = Extract<End, { readonly status: "refused" }>;

const refused = (code: Code, message: string, next: string, canSendAgain = false): Refusal => ({
  ...{ status: "refused", code, message, next, canSendAgain },
});

const undecided = (code: "unknown" | "never_sent", message: string, next: string): End => ({
  ...{ status: "undecided", code, message, next, canSendAgain: true },
});

export const invalid = (message: string): Refusal =>
  refused("invalid", message, "Correct it, and save it as a new change.");

export const tooMany = refused(
  "too_many_unsaved",
  "This page has too many changes that are not saved yet.",
  "Wait until they are saved, or drop some of them. Then make this change again.",
);

export const notLoaded = refused(
  "unavailable",
  "The canvas has not loaded yet.",
  "Wait until it has loaded. Then send this one again.",
  true,
);

/** For a request that is not on any list, so nobody can send it again. */
export const tooEarly = refused(
  "unavailable",
  "The canvas has not loaded yet.",
  "Wait until it has loaded. Then try again.",
);

export const noSuchRun = refused(
  "missing",
  "This page does not know that run.",
  "Wait until the canvas has loaded, and choose one of its runs.",
);

export const notLooked = refused(
  "unavailable",
  "This page still looks for changes that a closed tab left.",
  "Wait a moment. Then try again.",
);

export const savingFirst = refused(
  "unavailable",
  "A closed tab left changes that are saved first.",
  "Wait a moment. Then try again.",
);

export const noConnection = refused(
  "unavailable",
  "A closed tab left changes that are saved first, and there is no connection.",
  "Try again when the connection is back.",
);

export const noDevice = refused(
  "unavailable",
  "Another tab holds up this browser, so this page cannot see what a closed tab left.",
  "Close that tab. Then try again.",
);

export const runIsOver = refused(
  "other",
  "This belongs to a run that has ended, and nothing more of it is saved.",
  "Drop this change.",
);

const readHeld = ({ objectId, holder, leftMs }: Held): ReadonlyArray<HeldNode> =>
  isId(objectId) ? [{ node: objectId, by: holder, leftMs }] : [];

function readRefusal(reason: RefusalReason): End {
  switch (reason) {
    case RefusalReason.objectDeleted:
    case RefusalReason.objectMissing:
      return refused(
        "missing",
        "Something that this changes is not on the canvas any more.",
        "Drop this change.",
      );
    case RefusalReason.objectExists:
      return refused("other", "This was saved before.", "Drop this change.");
    case RefusalReason.objectTooLarge:
      return refused(
        "too_large",
        "A node would become too large.",
        "Save less in this node. Then drop this change.",
      );
    case RefusalReason.editTooLarge:
    case RefusalReason.tooLarge:
      return refused(
        "too_large",
        "These changes are too large to be saved together.",
        "Save them in smaller steps. Then drop this change.",
      );
    case RefusalReason.canvasFull:
      return refused(
        "canvas_full",
        "The canvas is full.",
        "Remove something from it. Then send this one again.",
        true,
      );
    case RefusalReason.changed:
      return refused(
        "changed",
        "Somebody else has changed this since the agent read it.",
        "Read it again, and make a new change.",
      );
    case RefusalReason.held:
      return refused(
        "held",
        "Somebody is moving or changing this right now.",
        "Wait until they let go, or go on with something else. Then read it again, and make a new change.",
      );
    case RefusalReason.runEnded:
      return runIsOver;
    case RefusalReason.notAllowed:
      return refused(
        "not_allowed",
        "You may only look at this canvas.",
        "Ask somebody who runs it for more. Then send this one again.",
        true,
      );
    case RefusalReason.startNeedsNewPass:
      return refused(
        "not_allowed",
        "Somebody stopped this agent, so this start is not allowed.",
        "Start the agent again.",
      );
    case RefusalReason.unavailable:
      return refused(
        "unavailable",
        "The server cannot save anything now.",
        "Send it again later.",
        true,
      );
    case RefusalReason.trapped:
      return refused(
        "crashed",
        "The server stopped on this change.",
        "Drop it, and tell the people who run the server.",
      );
    case RefusalReason.noChanges:
    case RefusalReason.fieldTwice:
      return invalid("The server cannot read these changes.");
    default:
      return refused(
        "other",
        "The server did not take this change.",
        "Load the page again. Then send it again.",
        true,
      );
  }
}

/** For a start or an undo that waits for an undo of another version. Its answer comes later. */
export const readHeldBack = (item: Item): End | undefined =>
  item.isHeldBack === true && item.state === "waiting"
    ? {
        ...undecided(
          item.step === "sent" ? "unknown" : "never_sent",
          item.step === "sent"
            ? "This waits for an older undo that nobody could confirm yet. It may have been done already."
            : "This waits for an older undo that nobody could confirm yet.",
          "It goes on when the older undo is confirmed, or when you drop that one. Or drop this one.",
        ),
        canSendAgain: false,
      }
    : undefined;

/** `undefined` for work that is saved or still waits. */
export function readEnd(item: Item): End | undefined {
  const { work } = item;

  if ("isFromBefore" in item && item.isFromBefore && runIn(work) !== undefined) {
    return item.state === "unknown"
      ? {
          ...undecided(
            "unknown",
            "Nobody can tell any more if this was saved, and its run is over since the canvas was set back.",
            "Look at the canvas. Then drop this change.",
          ),
          canSendAgain: false,
        }
      : runIsOver;
  }

  if (item.old === "unproven") {
    return {
      ...undecided(
        "unknown",
        "This undo was asked for in another version of the app. Nobody knows yet if it was done.",
        "Look at the run. If you do not need this note any more, drop it. Then what waits for it goes on.",
      ),
      canSendAgain: false,
    };
  }

  const end = readAny(item);

  if (end === undefined || item.work.kind === "changes") {
    return end;
  }

  const request = readRequest(item, end);

  return item.old === "ended"
    ? { ...request, canSendAgain: false, next: "Look at the run. Then drop this note." }
    : request;
}

function readRequest(item: Item, end: End): End {
  if ("isFromBefore" in item && item.isFromBefore && item.old !== "ended") {
    return {
      ...{ ...end, canSendAgain: false },
      next: "Look at the runs that the canvas has now.",
    };
  }

  if (item.state === "unknown") {
    return { ...end, next: "Look at the run first. If nothing happened to it, send this again." };
  }

  if (item.state === "left") {
    return { ...end, next: "Send it now, or drop it." };
  }

  if (item.state === "refused") {
    switch (item.reason) {
      case RefusalReason.otherContent:
        return item.old === "ended"
          ? { ...end, message: "Another edit has the same id as this undo." }
          : end;
      case RefusalReason.fieldsOnly:
        return refused(
          "other",
          "This run made or removed nodes, and an undo puts back only changed fields.",
          "Put it back by hand.",
        );
      case RefusalReason.runMissing:
        return noSuchRun;
      case RefusalReason.objectTooLarge:
      case RefusalReason.editTooLarge:
      case RefusalReason.tooLarge:
        return refused(
          "too_large",
          "This run changed too much to be put back in one step.",
          "Put it back by hand.",
        );
      default:
        return end;
    }
  }

  return end;
}

function readAny(item: Item): End | undefined {
  switch (item.state) {
    case "waiting":
    case "saved":
      return undefined;
    case "unknown":
      return undecided(
        "unknown",
        "Nobody can tell any more if this was saved.",
        "Look at the canvas first. If you send it again, it may happen twice.",
      );
    case "left":
      return undecided(
        "never_sent",
        "This was never sent, because its page was closed.",
        "Send it now, or drop it. It can undo newer work.",
      );
    case "refused":
      break;
  }

  if (item.reason === "not saved") {
    return refused(
      "other",
      item.isFromBefore
        ? "The canvas was set back to an older version. This is not in it."
        : "This was not saved.",
      "Send it again, or drop it. It can undo newer work.",
      true,
    );
  }

  if (item.reason === "not kept" && item.work.kind === "undo") {
    return refused("other", "This undo did not start.", "Try it again in a moment.", true);
  }

  return item.reason === "not kept"
    ? refused(
        "other",
        "This device could not keep the change.",
        "Send it again before you close the page.",
        true,
      )
    : { ...readRefusal(item.reason), ...(item.held && { held: item.held.flatMap(readHeld) }) };
}
