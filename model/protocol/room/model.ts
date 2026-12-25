import { pack, Register, unpack } from "../register.ts";
import type { Book, Model } from "../search.ts";
import { forget } from "./change.ts";
import { clientSteps } from "./clients.ts";
import { journalSteps } from "./journal.ts";
import { brokenBy, isDone } from "./promises.ts";
import type { RoomPromise } from "./promises.ts";
import { serverSteps } from "./servers.ts";
import { startOf } from "./state.ts";
import type { Client, Config, Journal, Rules, Server, State } from "./state.ts";

/** Commit, ownership, reconnecting, Stop and removal: two servers, two people and one journal. */
export const roomModel = (
  config: Config,
  watched: ReadonlyArray<RoomPromise> | null = null,
): Model<State> => {
  const rules: Rules = { ...config, has: (guard) => !config.without.has(guard) };

  return {
    start: startOf(config),
    steps: (state) =>
      [
        ...clientSteps(rules, state),
        ...serverSteps(rules, state),
        ...journalSteps(rules, state),
      ].map(({ name, next }) => ({ name, next: forget(next, rules) })),
    broken: (state) => brokenBy(state, rules, watched),
    isDone: (state) => isDone(state, rules),
    openBook,
  };
};

const openBook = (): Book<State> => {
  const journals = new Register<Journal>();
  const servers = new Register<Server>();
  const clients = new Register<Client>();
  const stories = new Register<State["story"]>();

  return {
    write: ({ journal, servers: { A, B }, clients: { Ann, Bo }, story }) =>
      pack(
        journals.numberOf(journal),
        servers.numberOf(A),
        servers.numberOf(B),
        clients.numberOf(Ann),
        clients.numberOf(Bo),
        stories.numberOf(story),
      ),
    read: (key) => ({
      journal: journals.valueOf(unpack(key, 0)),
      servers: { A: servers.valueOf(unpack(key, 1)), B: servers.valueOf(unpack(key, 2)) },
      clients: { Ann: clients.valueOf(unpack(key, 3)), Bo: clients.valueOf(unpack(key, 4)) },
      story: stories.valueOf(unpack(key, 5)),
    }),
  };
};
