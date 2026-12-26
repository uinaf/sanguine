import type { Step } from "../search.ts";
import { pageNames, serverNames } from "./state.ts";
import type {
  Fault,
  Journal,
  Message,
  Page,
  PageName,
  Request,
  Rules,
  Server,
  ServerName,
  Slip,
  State,
  UpServer,
} from "./state.ts";

export type Steps = ReadonlyArray<Step<State>>;

export const withServer = (state: State, name: ServerName, server: Server): State => ({
  ...state,
  servers: name === "A" ? { A: server, B: state.servers.B } : { A: state.servers.A, B: server },
});

export const changeServer = (state: State, name: ServerName, change: Partial<UpServer>): State => {
  const server = state.servers[name];

  return server.phase === "down" ? state : withServer(state, name, { ...server, ...change });
};

export const withJournal = (state: State, change: Partial<Journal>): State => ({
  ...state,
  journal: { ...state.journal, ...change },
});

export const withPage = (state: State, name: PageName, page: Page): State => ({
  ...state,
  pages:
    name === "page 1"
      ? { "page 1": page, "page 2": state.pages["page 2"] }
      : { "page 1": state.pages["page 1"], "page 2": page },
});

export const withStory = (state: State, change: Partial<State["story"]>): State => ({
  ...state,
  story: { ...state.story, ...change },
});

export const spend = (state: State, fault: Fault): State => {
  const { left } = state.story;

  return withStory(state, { left: { ...left, [fault]: left[fault] - 1 } });
};

export const slip = (state: State, name: Slip): State =>
  state.story.slips.includes(name)
    ? state
    : withStory(state, { slips: [...state.story.slips, name].toSorted() });

export const textOf = (value: Message | Request): string => JSON.stringify(value);

const sorted = (list: ReadonlyArray<Message>): ReadonlyArray<Message> =>
  list.toSorted((one, other) => (textOf(one) < textOf(other) ? -1 : 1));

export const send = (state: State, message: Message): State => ({
  ...state,
  messages: sorted([...state.messages, message]),
});

export const take = (state: State, message: Message): State => ({
  ...state,
  messages: state.messages.filter((each) => each !== message),
});

/** The page behind this message, if it still listens on this connection. */
export const listenerOf = (
  { pages }: State,
  { page: name, server, connection }: Message,
): Page | null => {
  const page = pages[name];

  return page?.at === server && page.connection === connection ? page : null;
};

/** The server is gone, or knows that it lost the canvas. Its connections and its work are lost. */
export const stepDown = (state: State, name: ServerName): State => {
  let next = withServer(state, name, { phase: "down" });

  for (const each of pageNames) {
    const page = next.pages[each];

    if (page?.at === name) {
      next = withPage(next, each, { ...page, at: null });
    }
  }

  return { ...next, messages: next.messages.filter(({ server }) => server !== name) };
};

const isSentAgain = (now: Message, before: Message): boolean =>
  now.kind === "edit" &&
  before.kind === "edit" &&
  now.page === before.page &&
  now.number === before.number;

/** Drops what nobody waits for any more, so that equal states become one. */
export const forget = (rules: Rules, state: State): State => {
  const isLate = ({ page, server: name, connection }: Message): boolean => {
    const server = state.servers[name];

    return server.phase === "serving" && server.connections[page] > connection;
  };

  const messages = rules.has("a server ignores old connections")
    ? state.messages.filter((message) => !isLate(message))
    : state.messages;

  const { journal, servers } = state;

  const requests = journal.requests.filter(
    (request) =>
      (request.history === journal.history && request.fence === journal.fence) ||
      serverNames.some((name) => {
        const server = state.servers[name];

        return (
          server.phase === "serving" &&
          server.open?.tag === "batch" &&
          textOf(server.open.request) === textOf(request)
        );
      }),
  );

  const forgetLooks = (server: Server): Server => {
    if (server.phase === "down" || server.looked.length === 0) {
      return server;
    }

    const waiting = [
      ...messages,
      ...(server.open?.tag === "batch" ? server.open.messages : []),
    ].filter((message) => state.servers[message.server] === server);

    const looked = server.looked
      .flatMap((each) => {
        const now =
          waiting.find((message) => textOf(message) === textOf(each.message)) ??
          waiting.find((message) => isSentAgain(message, each.message));

        return now ? [{ ...each, message: now }] : [];
      })
      .toSorted((one, other) => (textOf(one.message) < textOf(other.message) ? -1 : 1));

    return { ...server, looked };
  };

  return withJournal(
    { ...state, messages, servers: { A: forgetLooks(servers.A), B: forgetLooks(servers.B) } },
    { requests },
  );
};
