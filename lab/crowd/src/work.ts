import { setTimeout as sleep } from "node:timers/promises";

import { movesAt, turnsOf } from "./load.ts";

const patienceMs = 30_000;

/** Calls `act` once in each turn, whatever happened to the edit before. So a slow server gets no rest. */
export async function pace(
  { from, seconds, everyMs }: { from: number; seconds: number; everyMs: number },
  act: (turn: number) => Promise<void>,
): Promise<void> {
  const open = new Set<Promise<void>>();
  const till = from + seconds * 1000;
  const turns = turnsOf(everyMs, { seconds });

  for (let turn = 0; turn < turns; turn += 1) {
    const wait = from + movesAt(everyMs, turn, Math.random()) - Date.now();

    if (wait > 0) {
      await sleep(wait);
    }

    if (Date.now() > till) {
      break;
    }

    const edit = act(turn).finally(() => open.delete(edit));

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

export const pick = <T>(all: ReadonlyArray<T>): T => {
  const one = all[Math.floor(Math.random() * all.length)];

  if (one === undefined) {
    throw new Error("there is nothing to pick from");
  }

  return one;
};
