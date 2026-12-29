import type { SaveState } from "../inside.ts";
import type { PagePicture } from "../page.ts";
import { personOf } from "../client.ts";

export type DrawingState = {
  /** Everything of this device is saved, and the drawing shows it. */
  readonly isSaved: boolean;
  /** Edits without an answer. */
  readonly waiting: number;
  /**
   * Those of `waiting` that the device has not stored yet, from the call of `save` on. A reload loses
   * them. It also loses each of `unsaved` with `isOnDevice: false`, which does not count here.
   */
  readonly keeping: number;
  /** Why nothing can be saved now, in the words of `SaveState`. */
  readonly why: SaveState["why"];
  /**
   * `false` until the server has said who this is, and for somebody who can only look or has no access
   * any more. It stays `true` without a connection and with `no_pass`, which is no refusal: strokes wait
   * on the device, and the server decides about them later.
   */
  readonly canEdit: boolean;
  readonly you: string | null;
};

function whyNot(now: PagePicture): SaveState["why"] {
  if (now.tooOld === "page") {
    return "page_too_old";
  }

  if (now.access === "no_access" || now.access === "no_pass") {
    return now.access;
  }

  if (now.cannotLoad === true) {
    return "cannot_load";
  }

  if (!now.isWelcome) {
    return now.isFull === true ? "too_many_people" : "offline";
  }

  if (now.isPaused || now.isClosedTabPaused) {
    return "paused";
  }

  if (now.connection !== "live") {
    return "loading";
  }

  if (now.access === "view_only") {
    return "view_only";
  }

  if (now.noDevice !== null) {
    return `device_${now.noDevice}`;
  }

  return now.unreadUpTo > 0 ? "read_only" : now.whyLate;
}

/**
 * `isBehind`: something has an answer or a problem that the drawing does not show yet. `mayOnlyLook`:
 * what the server has said last. The picture itself forgets it without a connection.
 */
export function readState(now: PagePicture, isBehind: boolean, mayOnlyLook: boolean): DrawingState {
  const steps = now.list.flatMap((item) => (item.state === "waiting" ? [item.step] : []));
  const waiting = steps.length;
  const isKnown = now.mayUndo === "yes" && !now.hasMore && !now.isClosedTabUnreadable;

  return {
    isSaved: isKnown && now.you !== undefined && waiting === 0 && !isBehind,
    waiting,
    keeping: steps.filter((step) => step === "keeping").length,
    why: whyNot(now),
    canEdit: now.you !== undefined && !mayOnlyLook,
    you: now.you === undefined ? null : personOf(now.you),
  };
}

export const isSameState = (one: DrawingState, other: DrawingState): boolean =>
  one.isSaved === other.isSaved &&
  one.waiting === other.waiting &&
  one.keeping === other.keeping &&
  one.why === other.why &&
  one.canEdit === other.canEdit &&
  one.you === other.you;
