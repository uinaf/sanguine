import { pack, Register, unpack } from "../register.ts";
import type { Book, Model } from "../search.ts";
import { forget } from "./change.ts";
import { operatorSteps } from "./operator.ts";
import { checkerSteps, diskSteps, readerSteps } from "./others.ts";
import { serverSteps } from "./servers.ts";
import { startOf } from "./state.ts";
import type { Config, Journal, Rules, Server, State } from "./state.ts";

/** Two servers that take snapshots of one canvas and delete its old entries, a checker, and somebody who reads. */
export const snapshotsModel = (config: Config): Model<State> => {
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
            ...operatorSteps(rules, state),
          ].map(({ name, next }) => ({ name, next: forget(rules, next) })),
    broken: ({ story }) => story.slips,
    isDone: ({ journal, reader, story }) =>
      story.isRefused ||
      (journal.log.length === config.edits &&
        (!config.hasReader ||
          (reader.position === journal.log.length && reader.history === journal.history) ||
          story.damage.count >= story.damage.needed)),
    openBook,
  };
};

type Rest = Omit<State, "journal" | "servers">;

const openBook = (): Book<State> => {
  const journals = new Register<Journal>();
  const servers = new Register<Server>();
  const rests = new Register<Rest>();

  return {
    write: ({ journal, servers: { A, B }, ...rest }) =>
      pack(
        journals.numberOf(journal),
        servers.numberOf(A),
        servers.numberOf(B),
        rests.numberOf(rest),
      ),
    read: (key) => ({
      journal: journals.valueOf(unpack(key, 0)),
      servers: { A: servers.valueOf(unpack(key, 1)), B: servers.valueOf(unpack(key, 2)) },
      ...rests.valueOf(unpack(key, 3)),
    }),
  };
};
