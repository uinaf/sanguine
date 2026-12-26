import { setTimeout as setLater } from "node:timers";
import { setTimeout as sleep } from "node:timers/promises";

import { CouldNotRun } from "../../../tools/exit.ts";
import { graceMs, type Planned } from "./edits.ts";
import type { Plan } from "./load.ts";

const patienceMs = 30_000;

/** How long everybody has to get the last edit. Whoever needs longer makes the run prove nothing. */
export const settleFor = ({ isTiny }: Plan): number => (isTiny ? 10_000 : patienceMs);

/** Longer than anybody waits. */
export const lateFault = (plan: Plan): number => 2 * settleFor(plan);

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

/** Waits until every mark has an answer, or `forMs` has passed since it started. */
export async function waitForAnswers(
  marks: ReadonlyArray<number>,
  isAnswered: (mark: number) => boolean,
  forMs: number,
): Promise<void> {
  const stop = Date.now() + forMs;

  while (Date.now() < stop && !marks.every(isAnswered)) {
    await sleep(5);
  }
}

export async function until(isTrue: () => boolean): Promise<void> {
  const from = performance.now();

  while (!isTrue()) {
    if (performance.now() - from > patienceMs) {
      throw new CouldNotRun("the server did not answer");
    }

    await sleep(20);
  }
}

/** At once when it is 0, so a run without this fault is as before. */
export function afterMs(ms: number, act: () => void): void {
  if (ms > 0) {
    setLater(act, ms);
  } else {
    act();
  }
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
