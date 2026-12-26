import { setTimeout as sleep } from "node:timers/promises";

import { graceMs, type Planned } from "./edits.ts";

const patienceMs = 30_000;

/** Makes each edit at its moment, whatever happened to the one before. So a slow server gets no rest. */
export async function pace(
  { from, seconds, edits }: { from: number; seconds: number; edits: ReadonlyArray<Planned> },
  act: (edit: Planned) => Promise<void>,
): Promise<void> {
  const open = new Set<Promise<void>>();
  const till = from + seconds * 1000 + graceMs;

  for (const planned of edits) {
    const wait = from + planned.at - Date.now();

    if (wait > 0) {
      await sleep(wait);
    }

    if (Date.now() > till) {
      break;
    }

    const edit = act(planned).finally(() => open.delete(edit));

    open.add(edit);
  }

  await Promise.race([Promise.all(open), sleep(patienceMs, undefined, { ref: false })]);
}

export async function until(isTrue: () => boolean): Promise<boolean> {
  const from = performance.now();

  while (!isTrue()) {
    if (performance.now() - from > patienceMs) {
      return false;
    }

    await sleep(20);
  }

  return true;
}

/** Does it for a few at a time. */
export async function inGroups<T, R>(
  all: ReadonlyArray<T>,
  size: number,
  open: (each: T) => Promise<R>,
): Promise<Array<R>> {
  const done: Array<R> = [];

  for (let at = 0; at < all.length; at += size) {
    done.push(...(await Promise.all(all.slice(at, at + size).map(open))));
  }

  return done;
}
