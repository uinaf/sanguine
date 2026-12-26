import { pack, Register, unpack } from "../register.ts";
import type { Book, Model } from "../search.ts";
import type { Config, Guard, QueuePromise, State } from "./state.ts";
import { isAtRest, startOf, stepsOf, withForeign } from "./steps.ts";

/** One page with edits from an older version, a closed tab, and what waits behind them. */
export const queueModel = (
  config: Config,
  watched: ReadonlyArray<QueuePromise> | null = null,
): Model<State> => {
  const has = (guard: Guard): boolean => !config.without.has(guard);

  return {
    start: startOf(config),
    steps: (state) => stepsOf(config, has, state),
    broken: (state) =>
      withForeign(config, state).filter((each) => watched === null || watched.includes(each)),
    isDone: isAtRest,
    openBook,
  };
};

const openBook = (): Book<State> => {
  const pages = new Register<
    Pick<State, "items" | "later" | "tab" | "hasLooked" | "read" | "skipped">
  >();

  const worlds = new Register<Pick<State, "history" | "log" | "passedAt" | "left" | "broken">>();
  const wires = new Register<Pick<State, "wire" | "answers">>();

  return {
    write: ({ items, later, tab, hasLooked, read, skipped, wire, answers, ...world }) =>
      pack(
        pages.numberOf({ items, later, tab, hasLooked, read, skipped }),
        worlds.numberOf(world),
        wires.numberOf({ wire, answers }),
      ),
    read: (key) => ({
      ...pages.valueOf(unpack(key, 0)),
      ...worlds.valueOf(unpack(key, 1)),
      ...wires.valueOf(unpack(key, 2)),
    }),
  };
};
