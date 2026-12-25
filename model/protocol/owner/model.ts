import { Register, pack, unpack } from "../register.ts";
import type { Model } from "../search.ts";
import { people, startOf } from "./state.ts";
import type { Config, Rules, State } from "./state.ts";
import { stepsOf } from "./steps.ts";

/** Who owns a canvas while claims live: every story must end, with everybody at one owner. */
export const ownerModel = (config: Config): Model<State> => {
  const rules: Rules = { ...config, has: (guard) => !config.without.has(guard) };

  return {
    start: startOf(config),
    steps: (state) => stepsOf(rules, state),
    broken: () => [],
    isDone: ({ claim, clients, stops }) =>
      stops.length === 0 &&
      people.every((person) => clients[person].isSaved && clients[person].at === claim.owner),
    openBook: () => {
      const states = new Register<State>();

      return {
        write: (state) => pack(states.numberOf(state)),
        read: (key) => states.valueOf(unpack(key, 0)),
      };
    },
  };
};
