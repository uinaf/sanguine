import type { Step } from "../search.ts";
import { sendAway, slip, spend, stepDown, withClient, withMessage, withServer } from "./change.ts";
import {
  authorOf,
  cutoffEntry,
  decidesAgain,
  repeatsAtOnce,
  editOf,
  highestOf,
  knowsCutoff,
  messageOf,
  numberOf,
  people,
  readMessage,
  serverNames,
} from "./state.ts";
import type { Client, Entry, Person, Result, Rules, ServerName, State, UpServer } from "./state.ts";

export const clientSteps = (rules: Rules, state: State): ReadonlyArray<Step<State>> =>
  people.flatMap((person) => [
    ...edits(rules, state, person),
    ...connects(rules, state, person),
    ...receives(rules, state, person),
    ...hears(state, person),
  ]);

const edits = (rules: Rules, state: State, person: Person): ReadonlyArray<Step<State>> => {
  const { at, connection, results, sent } = state.clients[person];
  const number = results.length + 1;

  if (number > rules.edits[person] || at === "removed") {
    return [];
  }

  return [
    {
      name: `${person} makes ${editOf(person, number)}`,
      next: withClient(state, person, {
        results: [...results, "open"],
        sent: at === "offline" ? sent : withMessage(sent, messageOf(connection, number)),
      }),
    },
  ];
};

const connects = (rules: Rules, state: State, person: Person): ReadonlyArray<Step<State>> => {
  const { at } = state.clients[person];

  if (at === "A" || at === "B") {
    return state.story.left.drop === 0
      ? []
      : [
          {
            name: `${person} loses the connection`,
            next: withClient(spend(state, "drop"), person, { at: "offline" }),
          },
        ];
  }

  return at === "removed"
    ? []
    : serverNames.flatMap((name) => {
        const server = state.servers[name];

        return server.phase === "serving"
          ? [
              {
                name: `${person} connects to ${name}`,
                next: connect(rules, state, person, name, server),
              },
            ]
          : [];
      });
};

const connect = (
  rules: Rules,
  state: State,
  person: Person,
  name: ServerName,
  server: UpServer,
): State => {
  if (rules.cutoff === "removal" && person === "Bo" && knowsCutoff(server)) {
    return sendAway(state, server.known, rules);
  }

  const client = state.clients[person];
  const isAhead = client.entries.length > server.known.length;

  if (isAhead && rules.has("a client never goes back")) {
    return stepDown(state, name);
  }

  const connection = client.connection + 1;
  const open = client.results.flatMap((result, before) => (result === "open" ? [before + 1] : []));

  const oldest = decidesAgain(rules)
    ? open.find((number) => !server.known.includes(editOf(person, number)))
    : open[0];

  const next = withServer(state, name, {
    ...server,
    connections: { ...server.connections, [person]: connection },
    nextNumber: {
      ...server.nextNumber,
      [person]: firstNumber(rules, server, person, oldest ?? client.results.length + 1),
    },
  });

  const joined = withClient(next, person, {
    at: name,
    connection,
    entries: isAhead ? server.known : client.entries,
    sent: rules.has("a client sends its open edits again")
      ? open.reduce((sent, number) => withMessage(sent, messageOf(connection, number)), client.sent)
      : client.sent,
  });

  return isAhead ? slip(joined, "a client goes back") : joined;
};

const firstNumber = (
  rules: Rules,
  server: UpServer,
  person: Person,
  oldestOpen: number,
): number => {
  let number = oldestToDecide(rules, server, person, oldestOpen);

  while (repeatsAtOnce(rules) && server.refused.includes(editOf(person, number))) {
    number += 1;
  }

  return number;
};

const oldestToDecide = (
  rules: Rules,
  { known }: UpServer,
  person: Person,
  oldestOpen: number,
): number => {
  const afterStored = highestOf(known, person) + 1;

  if (
    rules.has("a client names its oldest open edit") &&
    (decidesAgain(rules) || oldestOpen > afterStored)
  ) {
    return oldestOpen;
  }

  return rules.has("the server knows an edit that comes again") ? afterStored : oldestOpen;
};

const receives = (rules: Rules, state: State, person: Person): ReadonlyArray<Step<State>> => {
  const client = state.clients[person];
  const server = client.at === "A" || client.at === "B" ? state.servers[client.at] : null;

  if (server?.phase !== "serving" || server.connections[person] !== client.connection) {
    return [];
  }

  const feed = feedOf(rules, server, person);
  const have = client.entries.length;

  const next = rules.has("entries are applied in order")
    ? feed.slice(have, have + 1)
    : feed.slice(have);

  return next.map((entry, after) => ({
    name: `${person} gets entry ${have + after + 1}`,
    next: withClient(state, person, {
      entries: [...client.entries, entry],
      results:
        authorOf(entry) === person ? settle(client, numberOf(entry), "saved") : client.results,
    }),
  }));
};

const feedOf = (rules: Rules, server: UpServer, person: Person): ReadonlyArray<Entry> => {
  const { known, open, isClosed } = server;

  const feed =
    rules.has("an edit is saved only when it is stored") || !open
      ? known
      : [...known, ...open.entries];

  const isLimited =
    rules.cutoff === "removal" &&
    person === "Bo" &&
    rules.has("a removed person gets no later entry");

  if (!isLimited) {
    return feed;
  }

  if (isClosed) {
    return [];
  }

  const end = feed.indexOf(cutoffEntry);

  return end === -1 ? feed : feed.slice(0, end);
};

const settle = (
  { results }: Client,
  number: number,
  result: "saved" | "refused",
): ReadonlyArray<Result> =>
  results[number - 1] === "open" ? results.with(number - 1, result) : results;

const hears = (state: State, person: Person): ReadonlyArray<Step<State>> => {
  const client = state.clients[person];

  return (["saved", "refused"] as const).flatMap((result) =>
    client.answers[result].map((message) => {
      const { connection, number } = readMessage(message);

      return {
        name: `${person} hears on connection ${connection}: ${editOf(person, number)} is ${result}`,
        next: withClient(state, person, { results: settle(client, number, result) }),
      };
    }),
  );
};
