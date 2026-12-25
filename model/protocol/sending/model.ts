import { pack, Register, unpack } from "../register.ts";
import type { Book, Model } from "../search.ts";
import { startOf } from "./state.ts";
import type { Config, State } from "./state.ts";
import { sendingSteps } from "./steps.ts";

/** One page with more edits than places, and a server that decides them in the order they come. */
export const sendingModel = (config: Config): Model<State> => ({
  start: startOf(config),
  steps: (state) => sendingSteps(config, (guard) => !config.without.has(guard), state),
  broken: ({ slips }) => slips,
  isDone: ({ edits }) => edits.every((step) => step === "done"),
  openBook,
});

type Rest = Pick<State, "isLive" | "onTheWay" | "left" | "slips">;

const openBook = (): Book<State> => {
  const edits = new Register<State["edits"]>();
  const toServers = new Register<State["toServer"]>();
  const toPages = new Register<State["toPage"]>();
  const decisions = new Register<State["decided"]>();
  const rests = new Register<Rest>();

  return {
    write: ({ edits: steps, toServer, toPage, decided, ...rest }) =>
      pack(
        edits.numberOf(steps),
        toServers.numberOf(toServer),
        toPages.numberOf(toPage),
        decisions.numberOf(decided),
        rests.numberOf(rest),
      ),
    read: (key) => ({
      edits: edits.valueOf(unpack(key, 0)),
      toServer: toServers.valueOf(unpack(key, 1)),
      toPage: toPages.valueOf(unpack(key, 2)),
      decided: decisions.valueOf(unpack(key, 3)),
      ...rests.valueOf(unpack(key, 4)),
    }),
  };
};
