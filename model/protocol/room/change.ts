import { authorOf, messageOf, numberOf, serverNames, waiterOf, batchOf, people } from "./state.ts";
import type {
  Client,
  Entry,
  Fault,
  Journal,
  Message,
  Person,
  Request,
  Rules,
  Server,
  ServerName,
  Slip,
  State,
  UpServer,
} from "./state.ts";

export const withServer = (state: State, name: ServerName, server: Server): State => ({
  ...state,
  servers: name === "A" ? { A: server, B: state.servers.B } : { A: state.servers.A, B: server },
});

export const withClient = (state: State, person: Person, change: Partial<Client>): State => {
  const client = { ...state.clients[person], ...change };

  return {
    ...state,
    clients:
      person === "Ann"
        ? { Ann: client, Bo: state.clients.Bo }
        : { Ann: state.clients.Ann, Bo: client },
  };
};

export const withJournal = (state: State, change: Partial<Journal>): State => ({
  ...state,
  journal: { ...state.journal, ...change },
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

export const withMessage = (
  messages: ReadonlyArray<Message>,
  message: Message,
): ReadonlyArray<Message> =>
  messages.includes(message) ? messages : [...messages, message].toSorted();

/** The server answers these edits, each on the connection of its author. */
export const answer = (
  state: State,
  { connections }: UpServer,
  entries: ReadonlyArray<Entry>,
  result: "saved" | "refused",
): State => {
  let next = state;

  for (const entry of entries) {
    const person = authorOf(entry);

    if (person !== null && connections[person] !== 0) {
      const { answers } = next.clients[person];
      const message = messageOf(connections[person], numberOf(entry));

      next = withClient(next, person, {
        answers: { ...answers, [result]: withMessage(answers[result], message) },
      });
    }
  }

  return next;
};

/** The server is gone, or knows that it lost the canvas. Its clients look for another one. */
export const stepDown = (state: State, name: ServerName): State => {
  let next = withServer(state, name, { phase: "down" });

  for (const person of people) {
    if (state.clients[person].at === name) {
      next = withClient(next, person, { at: "offline" });
    }
  }

  return next;
};

/** Bo's connection ends, and he hears what became of his open edits. */
export const sendAway = (state: State, known: ReadonlyArray<Entry>, rules: Rules): State =>
  withClient(state, "Bo", {
    at: "removed",
    results: state.clients.Bo.results.map((result, before) => {
      if (result !== "open") {
        return result;
      }

      const isStored = known.includes(`b${before + 1}`);

      return isStored && rules.has("a removed person hears the truth") ? "saved" : "refused";
    }),
  });

export const sendRequest = (state: State, request: Request): State => {
  const { requests } = state.journal;

  const same = requests.findIndex(
    ({ batch, isClosed, entries }) =>
      batch === request.batch &&
      isClosed === request.isClosed &&
      entries.join() === request.entries.join(),
  );

  const next =
    same === -1
      ? [...requests, request].toSorted((one, other) => (textOf(one) < textOf(other) ? -1 : 1))
      : requests.map((each, at) => (at === same ? { ...each, copies: each.copies + 1 } : each));

  return withJournal(state, { requests: next });
};

const textOf = ({ batch, isClosed, entries }: Request): string =>
  [batch, isClosed, ...entries].join();

const keep = <T>(list: ReadonlyArray<T>, isKept: (value: T) => boolean): ReadonlyArray<T> =>
  list.every(isKept) ? list : list.filter(isKept);

/** Drops what can not matter any more. States with the same future are then the same state. */
export const forget = (state: State, rules: Rules): State => {
  const { journal, servers } = state;

  const canStillCount = (request: Request): boolean =>
    waiterOf(state, request) !== null ||
    !(
      (rules.has("the journal checks the fence") && request.fence < journal.fence) ||
      (rules.has("the journal checks the head") && request.expectedHead < journal.log.length) ||
      (rules.cutoffIn === "journal" &&
        rules.has("the journal checks the closed door") &&
        request.isClosed !== journal.isClosed)
    );

  const requests = keep(
    journal.requests,
    (request) => request.copies > 0 && canStillCount(request),
  );

  const isAskedFor =
    requests.some(({ batch }) => batch === journal.lastBatch) ||
    serverNames.some((name) => {
      const server = servers[name];

      return (
        server.phase === "serving" && server.open !== null && batchOf(server) === journal.lastBatch
      );
    });

  const lastBatch = isAskedFor ? journal.lastBatch : null;

  let next =
    requests === journal.requests && lastBatch === journal.lastBatch
      ? state
      : withJournal(state, { requests, lastBatch });

  for (const person of people) {
    const client = forgetMessages(next, person, rules);

    if (client !== next.clients[person]) {
      next = withClient(next, person, client);
    }
  }

  for (const name of serverNames) {
    const server = next.servers[name];

    if (server.phase !== "down" && server.refused.length > 0) {
      const refused = keep(server.refused, (entry) => isOpen(next, entry));
      next = refused === server.refused ? next : withServer(next, name, { ...server, refused });
    }
  }

  return next;
};

const isOpen = ({ clients }: State, entry: Entry): boolean => {
  const person = authorOf(entry);

  return person !== null && clients[person].results[numberOf(entry) - 1] === "open";
};

const forgetMessages = ({ servers, clients }: State, person: Person, rules: Rules): Client => {
  const client = clients[person];

  const open = serverNames.flatMap((name) => {
    const server = servers[name];

    return server.phase === "down" ? [] : [server.connections[person]];
  });

  const sent = rules.has("the server ignores old connections")
    ? keep(client.sent, (message) =>
        open.some((connection) => connection !== 0 && message.startsWith(`${connection}:`)),
      )
    : client.sent;

  const isAwaited = (message: Message): boolean =>
    client.at !== "removed" &&
    client.results[Number(message.slice(message.indexOf(":") + 1)) - 1] === "open" &&
    (!rules.has("the client ignores old connections") ||
      message.startsWith(`${client.connection}:`));

  const saved = keep(client.answers.saved, isAwaited);
  const refused = keep(client.answers.refused, isAwaited);

  const isSame =
    sent === client.sent && saved === client.answers.saved && refused === client.answers.refused;

  return isSame ? client : { ...client, sent, answers: { saved, refused } };
};
