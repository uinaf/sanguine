import { type Edit, RunEnd } from "@sanguine.build/proto/v1";
import type { Item, Kept, OpenEdit, UnseenEdit, Work } from "./client.ts";
import type { InitialName } from "./initial.ts";
import type { Confirmed } from "./seen.ts";

export const undoMeaning = 2;

/**
 * The reply can arrive before the entry. It belongs to this edit and the item that shows it, even
 * when another edit uses the same changes. After a reload only the entry tells.
 */
export const savedAt = new WeakMap<OpenEdit | Item, Confirmed>();

export const textOf = (random: Uint8Array): string =>
  Array.from(random, (byte) => byte.toString(16).padStart(2, "0")).join("");

export const identity = ({ madeIn, madeAt, random, digest }: Edit): string =>
  JSON.stringify([textOf(random), madeAt, madeIn, textOf(digest)]);

export type Named = { edit: Edit; undoMeans?: number | undefined };

export type HoldBack = "no" | "until it has looked" | "for an unresolved undo";

const reasonOf = (reason: RunEnd): Extract<Work, { kind: "end" }>["reason"] =>
  reason === RunEnd.finished ? "finished" : reason === RunEnd.failed ? "failed" : "stopped";

export function workOf({ changes, run, request, countsIn }: Edit, initial?: InitialName): Work {
  const acting = { ...(run !== 0 && { run }), ...(countsIn !== "" && { countsIn }) };

  if (request?.kind.case === "startRun") {
    const { name, plannedObjects } = request.kind.value;

    return { kind: "start", name, plannedObjects };
  }

  if (request?.kind.case === "endRun") {
    const { run: target, reason } = request.kind.value;

    return {
      ...{ kind: "end", target, reason: reasonOf(reason) },
      ...{ ...acting, countsIn },
    };
  }

  if (request?.kind.case === "undoRun") {
    return { kind: "undo", target: request.kind.value.run, ...acting, countsIn };
  }

  return { kind: "changes", changes, ...acting, ...(initial !== undefined && { initial }) };
}

export function isOld({ edit, undoMeans }: Named): boolean {
  return edit.request?.kind.case === "undoRun" && undoMeans !== undoMeaning;
}

/** A start or an undo. Only these wait for an undo of another version. */
export const isStartOrUndo = ({ edit: { request } }: Named): boolean =>
  request?.kind.case === "startRun" || request?.kind.case === "undoRun";

export const isUnresolved = (each: UnseenEdit): boolean =>
  isOld(each) &&
  (each.how.state === "asked" ||
    each.how.state === "left" ||
    (each.how.state === "refused" && each.how.reason === "not saved"));

/** Takes every undo of another version out of the open edits, so that the page only asks for it. */
export function setOldAside(kept: Kept): Kept {
  const old = kept.edits.filter(isOld).map(({ state: _, ...named }): UnseenEdit => ({
    ...named,
    ...{ how: { state: "asked" }, historyId: kept.historyId },
  }));

  return {
    ...kept,
    edits: kept.edits.filter((each) => !isOld(each)),
    unseen: [
      ...kept.unseen.map((each) =>
        isUnresolved(each)
          ? { ...each, goesAfter: undefined, how: { state: "asked" } as const }
          : each,
      ),
      ...old,
    ],
  };
}
