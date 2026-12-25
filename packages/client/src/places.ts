import { type Edit, RunEnd } from "@sanguine.build/proto/v1";

import { places } from "./budget.ts";

type Sendable = { readonly edit: Edit; readonly state: "open" | "sent" | "saved" };

const isUndo = ({ request }: Edit): boolean => request?.kind.case === "undoRun";

const isStop = ({ request }: Edit): boolean =>
  request?.kind.case === "endRun" && request.kind.value.reason === RunEnd.stopped;

/**
 * What goes out now, so that no more than `places` are on their way (W4). `onWay` has the numbers that
 * went out on this connection. One that is done has left `edits` or is saved, so it takes no place.
 */
export function nextToSend<E extends Sendable>(
  edits: ReadonlyArray<E>,
  onWay: ReadonlySet<number>,
): Array<E> {
  const free = { ...places };
  const waiting: Array<E> = [];
  const next: Array<E> = [];

  const poolOf = ({ edit }: E): keyof typeof places =>
    isStop(edit) || isUndo(edit) ? "requests" : "edits";

  for (const each of edits) {
    if (each.state === "saved") {
      continue;
    }

    if (onWay.has(each.edit.number)) {
      free[poolOf(each)] -= 1;
    } else {
      waiting.push(each);
    }
  }

  const take = (each: E): boolean => {
    const pool = poolOf(each);

    if (free[pool] <= 0) {
      return false;
    }

    free[pool] -= 1;
    next.push(each);

    return true;
  };

  waiting.filter(({ edit }) => isStop(edit)).every(take);
  waiting.filter(({ edit }) => !isStop(edit)).every(take);

  return next;
}
