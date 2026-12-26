import { pack, Register, unpack } from "../register.ts";
import type { Book, Model } from "../search.ts";
import { forget } from "./change.ts";
import { journalSteps } from "./journal.ts";
import { editsIn, pageSteps } from "./pages.ts";
import { findIn, serverSteps } from "./servers.ts";
import { pageNames, startOf } from "./state.ts";
import type { Config, Journal, Rules, Server, State } from "./state.ts";

export const twice = "an edit is stored twice";

export type ResendPromise = typeof twice | State["story"]["slips"][number];

/** One edit that is sent again: by two pages, over new connections, after restores and deletions. */
export const resendModel = (
  config: Config,
  passed: ReadonlyArray<ResendPromise> = [],
): Model<State> => {
  const rules: Rules = { ...config, has: (guard) => !config.without.has(guard) };

  return {
    start: startOf(config),
    steps: (state) =>
      [...pageSteps(rules, state), ...serverSteps(rules, state), ...journalSteps(rules, state)].map(
        ({ name, next }) => ({ name, next: forget(rules, next) }),
      ),
    broken: (state) =>
      [
        ...(editsIn(state) > 1 ? [twice] : []),
        ...(config.updated &&
        state.messages.some(({ page, kind }) => page === "page 1" && kind === "edit")
          ? ["an updated page sends an incompatible edit"]
          : []),
        ...state.story.slips,
      ].filter((promise) => !passed.some((each) => each === promise)),
    isDone: (state) =>
      state.messages.length === 0 && pageNames.every((name) => isRight(state, name)),
    openBook,
  };
};

const isRight = ({ journal, pages }: State, name: (typeof pageNames)[number]): boolean => {
  const page = pages[name];

  if (!page || page.view === "saved" || page.view === "unknown") {
    return true;
  }

  return (
    (page.view === "refused" || page.view === "not in the log") &&
    findIn(journal, page.madeAt) === null
  );
};

type Rest = Pick<State, "pages" | "messages">;

const openBook = (): Book<State> => {
  const journals = new Register<Journal>();
  const servers = new Register<Server>();
  const rests = new Register<Rest>();
  const stories = new Register<State["story"]>();

  return {
    write: ({ journal, servers: { A, B }, pages, messages, story }) =>
      pack(
        journals.numberOf(journal),
        servers.numberOf(A),
        servers.numberOf(B),
        rests.numberOf({ pages, messages }),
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
