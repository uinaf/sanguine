import { pack, Register, unpack } from "../register.ts";
import type { Book, Model } from "../search.ts";
import { start } from "./state.ts";
import type { Config, Message, State } from "./state.ts";
import { dragSteps } from "./steps.ts";

/** Ann drags one object several times, and Bo watches. */
export const dragsModel = (config: Config): Model<State> => ({
  start,
  steps: (state) => dragSteps(config, (guard) => !config.without.has(guard), state),
  broken: ({ slips }) => slips,
  isDone: ({ bo }) => bo.drag === null,
  openBook,
});

type Rest = Pick<State, "ann" | "slips">;

const openBook = (): Book<State> => {
  const lists = new Register<ReadonlyArray<Message>>();
  const servers = new Register<State["server"]>();
  const bos = new Register<State["bo"]>();
  const rests = new Register<Rest>();

  return {
    write: ({ toServer, server, toBo, bo, ann, slips }) =>
      pack(
        lists.numberOf(toServer),
        servers.numberOf(server),
        lists.numberOf(toBo),
        bos.numberOf(bo),
        rests.numberOf({ ann, slips }),
      ),
    read: (key) => ({
      toServer: lists.valueOf(unpack(key, 0)),
      server: servers.valueOf(unpack(key, 1)),
      toBo: lists.valueOf(unpack(key, 2)),
      bo: bos.valueOf(unpack(key, 3)),
      ...rests.valueOf(unpack(key, 4)),
    }),
  };
};
