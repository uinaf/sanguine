import { replay, search } from "./search.ts";
import type { Model, Outcome, Replay } from "./search.ts";

export type Expected =
  | { readonly tag: "holds"; readonly states: number; readonly steps: number }
  | {
      readonly tag: "breaks";
      readonly promise: string;
      /** A shortest story that breaks it. */
      readonly story: ReadonlyArray<string>;
    };

export type Broken = Extract<Expected, { tag: "breaks" }>;

export interface Case {
  readonly name: string;
  /** It takes too long for each pull request. */
  readonly isWide: boolean;
  /** The guards that are taken out. */
  readonly without: ReadonlyArray<string>;
  readonly expected: Expected;
  readonly run: () => Outcome;
  readonly replay: (story: ReadonlyArray<string>) => Replay;
  /** The same story when a case watches every promise, as the cases with every guard do. */
  readonly replayWatchingAll: (story: ReadonlyArray<string>) => Replay;
  /** The same story when every guard is there. */
  readonly replayWithGuards: (story: ReadonlyArray<string>) => Replay;
}

export const caseOf = <S>({
  name,
  model,
  guarded,
  watchedWhole = model,
  expected,
  without = [],
  isWide = false,
  mustEnd = false,
}: {
  name: string;
  model: Model<S>;
  guarded: Model<S>;
  watchedWhole?: Model<S>;
  expected: Expected;
  without?: ReadonlyArray<string>;
  isWide?: boolean;
  mustEnd?: boolean;
}): Case => ({
  name,
  isWide,
  without,
  expected,
  run: () => search(model, { mustEnd }),
  replay: (story) => replay(model, story, { mustEnd }),
  replayWatchingAll: (story) => replay(watchedWhole, story, { mustEnd }),
  replayWithGuards: (story) => replay(guarded, story, { mustEnd }),
});

/** What differs from the expected result, or null. */
export const differenceOf = ({ expected }: Case, outcome: Outcome): string | null => {
  if (outcome.tag === "unfinished") {
    return `it was not finished after ${outcome.states} states`;
  }

  if (outcome.tag === "holds") {
    if (expected.tag === "breaks") {
      return `every promise holds, but "${expected.promise}" had to break`;
    }

    return outcome.states === expected.states && outcome.steps === expected.steps
      ? null
      : `${outcome.states} states and ${outcome.steps} steps, not ${expected.states} and ${expected.steps}`;
  }

  const found = `${outcome.promises.join(", ")}:\n  ${outcome.story.join("\n  ")}`;

  if (expected.tag === "holds") {
    return found;
  }

  return outcome.promises.includes(expected.promise) &&
    outcome.story.length === expected.story.length
    ? null
    : `not "${expected.promise}" after ${expected.story.length} steps, but ${found}`;
};

export type SavedStories = Readonly<Record<string, Omit<Broken, "tag">>>;

/** A missing story is a mistake in the list of cases, and not a result. */
export const storyOf = (stories: SavedStories, name: string): Broken => {
  const story = stories[name];

  if (!story) {
    throw new Error(`no saved story for "${name}"`);
  }

  return { tag: "breaks", ...story };
};
