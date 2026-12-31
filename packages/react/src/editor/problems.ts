import type { Unsaved } from "./words.ts";

export type Problem = {
  /** The unsaved work that an action failed on. `null`: only this problem still tells of what was lost. */
  readonly item: string | null;
  readonly text: string;
  readonly times: number;
};

type Problems = ReadonlyArray<Problem>;

type Failure = { readonly item: string | null; readonly text: string };

export const keyOf = ({ item, text }: Problem): string => JSON.stringify([item, text]);

const isTold = ({ text }: Failure, { message, next }: Unsaved): boolean =>
  `${message} ${next}`.trim() === text;

/** Leaves out what the list of unsaved work says already, now that the action has failed. */
export function withFailure(
  problems: Problems,
  failure: Failure,
  unsaved: ReadonlyArray<Unsaved>,
): Problems {
  const own = unsaved.find(({ id }) => id === failure.item);

  if ((own === undefined ? unsaved : [own]).some((each) => isTold(failure, each))) {
    return problems;
  }

  const item = own === undefined ? null : own.id;
  const key = keyOf({ item, text: failure.text, times: 1 });
  const before = problems.find((each) => keyOf(each) === key);
  const now = { item, text: failure.text, times: (before?.times ?? 0) + 1 };

  return [...problems.filter((each) => each !== before), now];
}

/** Forgets how the last action on this work ended, because the person begins a new one. */
export const withoutItem = (problems: Problems, item: string): Problems =>
  problems.filter((each) => each.item !== item);

export const lostOnly = (problems: Problems): Problems =>
  problems.filter(({ item }) => item === null);

/** Work that has left the list needs no words about an action on it any more. */
export const stillTrue = (problems: Problems, unsaved: ReadonlyArray<Unsaved>): Problems =>
  problems.filter(({ item }) => item === null || unsaved.some(({ id }) => id === item));
