import { pack, Register, unpack } from "../register.ts";
import type { Book, Model } from "../search.ts";
import { startOf } from "./state.ts";
import type { Config, Connection, Page, State } from "./state.ts";
import { heldBySocket, readerSteps, waitingIn } from "./steps.ts";

export const tooMuch = "more than the window is on its way to an honest reader";
export const tooMuchHeld = "the server holds more than the window for one reader";

/** One reader who gets the log in parts, with a window. Its two edits are saved and refused. */
export const readersModel = (config: Config): Model<State> => ({
  start: startOf(config),
  steps: (state) => readerSteps(config, (guard) => !config.without.has(guard), state),
  broken: (state) => [
    ...(state.left.lie === config.lie && waitingIn(state) > config.window ? [tooMuch] : []),
    ...(heldBySocket(config, state) > config.window ? [tooMuchHeld] : []),
    ...state.slips,
  ],
  isDone: ({ page, mayRead }) =>
    page.hasSaved && page.hasRefused && (!mayRead || page.applied === config.entries.length),
  openBook,
});

type Rest = Pick<State, "head" | "mayRead" | "left" | "slips">;

const openBook = (): Book<State> => {
  const connections = new Register<Connection | null>();
  const downs = new Register<State["down"]>();
  const ups = new Register<State["up"]>();
  const pages = new Register<Page>();
  const rests = new Register<Rest>();

  return {
    write: ({ connection, down, up, page, ...rest }) =>
      pack(
        connections.numberOf(connection),
        downs.numberOf(down),
        ups.numberOf(up),
        pages.numberOf(page),
        rests.numberOf(rest),
      ),
    read: (key) => ({
      connection: connections.valueOf(unpack(key, 0)),
      down: downs.valueOf(unpack(key, 1)),
      up: ups.valueOf(unpack(key, 2)),
      page: pages.valueOf(unpack(key, 3)),
      ...rests.valueOf(unpack(key, 4)),
    }),
  };
};
