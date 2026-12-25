import { pack, Register, unpack } from "../register.ts";
import type { Book, Model } from "../search.ts";
import { forget } from "./change.ts";
import { followerSteps } from "./follower.ts";
import { journalSteps } from "./journal.ts";
import { peopleSteps } from "./people.ts";
import { brokenBy, isDone } from "./promises.ts";
import { serverSteps } from "./servers.ts";
import { startOf } from "./state.ts";
import type { Config, Journal, Rules, Server, State } from "./state.ts";

/** One canvas and one artifact in it: two servers, two people, a removal, a restore and a follower. */
export const logsModel = (config: Config): Model<State> => {
  const rules: Rules = { ...config, has: (guard) => !config.without.has(guard) };

  return {
    start: startOf(config),
    steps: (state) =>
      [
        ...peopleSteps(rules, state),
        ...serverSteps(rules, state),
        ...journalSteps(rules, state),
        ...followerSteps(rules, state),
      ].map(({ name, next }) => ({ name, next: forget(next, rules) })),
    broken: brokenBy,
    isDone: (state) => isDone(state, rules),
    openBook,
  };
};

type Rest = Pick<State, "saves" | "follower">;

const openBook = (): Book<State> => {
  const journals = new Register<Journal>();
  const servers = new Register<Server>();
  const rests = new Register<Rest>();
  const stories = new Register<State["story"]>();

  return {
    write: ({ journal, servers: { A, B }, saves, follower, story }) =>
      pack(
        journals.numberOf(journal),
        servers.numberOf(A),
        servers.numberOf(B),
        rests.numberOf({ saves, follower }),
        stories.numberOf(story),
      ),
    read: (key) => ({
      journal: journals.valueOf(unpack(key, 0)),
      servers: { A: servers.valueOf(unpack(key, 1)), B: servers.valueOf(unpack(key, 2)) },
      ...rests.valueOf(unpack(key, 3)),
      story: stories.valueOf(unpack(key, 4)),
    }),
  };
};
