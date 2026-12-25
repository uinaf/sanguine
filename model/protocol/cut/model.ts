import { pack, Register, unpack } from "../register.ts";
import type { Book, Model } from "../search.ts";
import { forget } from "./change.ts";
import { hasEveryEntryAfter } from "./log.ts";
import { checkerSteps, diskSteps, readerSteps } from "./others.ts";
import { serverSteps } from "./servers.ts";
import { startOf } from "./state.ts";
import type { Config, Journal, Rules, Server, State } from "./state.ts";

/** Two servers that take snapshots of one canvas and cut its log, a checker, and somebody who reads. */
export const cutModel = (config: Config): Model<State> => {
  const rules: Rules = { ...config, has: (guard) => !config.without.has(guard) };

  return {
    start: startOf(config),
    steps: (state) =>
      state.story.isRefused
        ? []
        : [
            ...serverSteps(rules, state),
            ...checkerSteps(rules, state),
            ...diskSteps(state),
            ...readerSteps(rules, state),
          ].map(({ name, next }) => ({ name, next: forget(next) })),
    broken: (state) =>
      hasEveryEntryAfter(state, state.story.deletedTo)
        ? state.story.slips
        : [...state.story.slips, "an entry is gone before its time"],
    isDone: ({ journal, reader, story }) =>
      story.isRefused ||
      (journal.head === config.edits &&
        (!config.hasReader || reader.position === journal.head || story.damagedSinceLook >= 2)),
    openBook,
  };
};

type Rest = Pick<State, "checker" | "reader" | "story">;

const openBook = (): Book<State> => {
  const journals = new Register<Journal>();
  const servers = new Register<Server>();
  const rests = new Register<Rest>();

  return {
    write: ({ journal, servers: { A, B }, checker, reader, story }) =>
      pack(
        journals.numberOf(journal),
        servers.numberOf(A),
        servers.numberOf(B),
        rests.numberOf({ checker, reader, story }),
      ),
    read: (key) => ({
      journal: journals.valueOf(unpack(key, 0)),
      servers: { A: servers.valueOf(unpack(key, 1)), B: servers.valueOf(unpack(key, 2)) },
      ...rests.valueOf(unpack(key, 3)),
    }),
  };
};
