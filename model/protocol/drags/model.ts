import { pack, Register, unpack } from "../register.ts";
import type { Book, Model } from "../search.ts";
import { startOf } from "./state.ts";
import type { Config, State } from "./state.ts";
import { dragSteps } from "./steps.ts";

/** Ann drags one object several times, and Bo watches. */
export const dragsModel = (config: Config): Model<State> => ({
  start: startOf(config),
  steps: (state) => dragSteps(config, (guard) => !config.without.has(guard), state),
  broken: ({ slips }) => slips,
  isDone: ({ bo }) => bo.drag === null,
  openBook,
});

type Rest = Pick<State, "ann" | "drop" | "slips">;

const openBook = (): Book<State> => {
  const toServers = new Register<State["toServer"]>();
  const servers = new Register<State["server"]>();
  const toBos = new Register<State["toBo"]>();
  const bos = new Register<State["bo"]>();
  const rests = new Register<Rest>();

  return {
    write: ({ toServer, server, toBo, bo, ann, drop, slips }) =>
      pack(
        toServers.numberOf(toServer),
        servers.numberOf(server),
        toBos.numberOf(toBo),
        bos.numberOf(bo),
        rests.numberOf({ ann, drop, slips }),
      ),
    read: (key) => ({
      toServer: toServers.valueOf(unpack(key, 0)),
      server: servers.valueOf(unpack(key, 1)),
      toBo: toBos.valueOf(unpack(key, 2)),
      bo: bos.valueOf(unpack(key, 3)),
      ...rests.valueOf(unpack(key, 4)),
    }),
  };
};
