import type { Step } from "../search.ts";
import {
  answer,
  refuse,
  sendAway,
  sendRequest,
  slip,
  spend,
  stepDown,
  withJournal,
  withServer,
  withStory,
} from "./change.ts";
import {
  authorOf,
  batchOf,
  cutoffEntry,
  decidesAgain,
  eachPerson,
  editOf,
  highestOf,
  isOwner,
  knowsCutoff,
  messageOf,
  newServer,
  nextOf,
  repeatsAtOnce,
  numberOf,
  numbersOf,
  people,
  rivalOf,
  serverNames,
} from "./state.ts";
import type { Entry, Person, Refusal, Rules, ServerName, State, UpServer } from "./state.ts";

type Steps = ReadonlyArray<Step<State>>;

export const serverSteps = (rules: Rules, state: State): Steps =>
  serverNames.flatMap((name) => {
    const server = state.servers[name];

    return [
      ...claims(rules, state, name),
      ...(server.phase === "down" ? [] : stops(rules, state, name, server)),
      ...(server.phase === "serving"
        ? [
            ...sendsAgain(rules, state, name, server),
            ...finishesCutoff(rules, state, name, server),
            ...answersAgain(rules, state, name, server),
            ...decides(rules, state, name, server),
          ]
        : []),
    ];
  });

const claims = (rules: Rules, state: State, name: ServerName): Steps => {
  const { journal, servers, story } = state;
  const server = servers[name];
  const isEarly = !rules.has("a new owner claims before it reads");
  const isTakeover = isOwner(state, rivalOf(name));
  const isAllowed = !isTakeover || story.left.takeover > 0;
  const paid = isTakeover ? spend(state, "takeover") : state;
  const fence = journal.fence + 1;

  const read = (from: State, reader: UpServer): Step<State> => ({
    name: `${name} reads the log`,
    next: withServer(from, name, {
      ...reader,
      phase: isEarly ? "claimed" : "serving",
      known: journal.log,
      isClosed: journal.isClosed,
    }),
  });

  const steps: Array<Step<State>> = [];

  if (isAllowed && server.phase === "down" && story.left.lostAnswer > 0) {
    steps.push({
      name: `${name} claims, but the answer is lost`,
      next: spend(withJournal(paid, { fence }), "lostAnswer"),
    });
  }

  if (isAllowed && server.phase === "down") {
    steps.push(
      isEarly
        ? read(state, newServer(0))
        : {
            name: `${name} claims`,
            next: withServer(withJournal(paid, { fence }), name, newServer(fence)),
          },
    );
  }

  if (server.phase === "claimed" && !isEarly) {
    steps.push(read(state, server));
  }

  if (isAllowed && server.phase === "claimed" && isEarly) {
    steps.push({
      name: `${name} claims`,
      next: withServer(withJournal(paid, { fence }), name, { ...server, phase: "serving", fence }),
    });
  }

  return steps;
};

const stops = (rules: Rules, state: State, name: ServerName, server: UpServer): Steps => {
  const { journal, story } = state;
  const steps: Array<Step<State>> = [];

  if (story.left.crash > 0) {
    steps.push({ name: `${name} crashes`, next: stepDown(spend(state, "crash"), name) });
  }

  const hasClaimed = server.phase === "serving" || rules.has("a new owner claims before it reads");

  if (!hasClaimed || !rules.has("a server learns that it lost its claim")) {
    return steps;
  }

  if (server.fence < journal.fence) {
    steps.push({ name: `${name} learns that it lost its claim`, next: stepDown(state, name) });
  } else if (
    rules.cutoffIn === "journal" &&
    server.phase === "serving" &&
    !server.open &&
    server.isClosed !== journal.isClosed
  ) {
    steps.push({
      name: `${name} learns that the door is closed`,
      next: withServer(state, name, { ...server, isClosed: journal.isClosed }),
    });
  }

  return steps;
};

export const requestOf = (server: UpServer, entries: ReadonlyArray<Entry>) => ({
  batch: batchOf(server),
  fence: server.fence,
  expectedHead: server.known.length,
  isClosed: server.isClosed,
  entries,
  copies: 1,
});

/** Settles nothing. The next batch on the same head is another decision. */
export const refuseBatch = (server: UpServer, entries: ReadonlyArray<Entry>): UpServer => ({
  ...giveUpBatch(server),
  refused: [...server.refused, ...entries.filter((entry) => authorOf(entry))].toSorted(),
});

export const giveUpBatch = (server: UpServer): UpServer => ({
  ...server,
  open: null,
  decision: server.decision + 1,
});

/** The edits are not settled, so the server takes them again. */
export const takeBack = (server: UpServer, entries: ReadonlyArray<Entry>): UpServer => ({
  ...server,
  nextNumber: eachPerson((person) =>
    Math.min(server.nextNumber[person], ...numbersOf(entries, person)),
  ),
});

const countsAttempts = ({ budget }: Rules): boolean => budget.failure > 0 || budget.tooLarge > 0;

/** What the journal hears, as a story names it. */
export const nameOf = (batch: string, entries: ReadonlyArray<Entry>): string =>
  `${entries.length === 0 ? "renew" : "batch"} ${batch}`;

const sendsAgain = (rules: Rules, state: State, name: ServerName, server: UpServer): Steps => {
  const { open } = server;

  if (!open || open.answer) {
    return [];
  }

  const steps: Array<Step<State>> = [];
  const isCounted = countsAttempts(rules) && open.entries.length > 0;
  const isOnItsWay = state.journal.requests.some(({ batch }) => batch === batchOf(server));

  if ((!isOnItsWay || state.story.left.copy > 0) && !(isCounted && open.attempts >= 3)) {
    const again = withServer(isOnItsWay ? spend(state, "copy") : state, name, {
      ...server,
      open: { ...open, isSentAgain: true, attempts: isCounted ? open.attempts + 1 : 0 },
    });

    steps.push({
      name: `${name} sends ${nameOf(batchOf(server), open.entries)} again`,
      next: sendRequest(again, requestOf(server, open.entries)),
    });
  }

  if (!open.isSentAgain && !rules.has("a timeout is unknown")) {
    steps.push({
      name: `${name} takes the timeout as a refusal`,
      next: withServer(
        answer(state, server, open.entries, "refused"),
        name,
        refuseBatch(server, open.entries),
      ),
    });
  } else if (!open.isSentAgain && !rules.has("one batch is open at a time")) {
    steps.push({
      name: `${name} forgets its open batch`,
      next: withServer(state, name, giveUpBatch(takeBack(server, open.entries))),
    });
  }

  return steps;
};

const finishesCutoff = (rules: Rules, state: State, name: ServerName, server: UpServer): Steps => {
  const { journal, story, clients } = state;
  const isEntry = rules.has("a cutoff is an entry");
  const steps: Array<Step<State>> = [];

  if (
    rules.cutoffIn === "log" &&
    story.cutoff.tag === "asked" &&
    (isEntry ? server.known.includes(cutoffEntry) : !server.open)
  ) {
    const next = withStory(state, { cutoff: { tag: "returned", head: journal.log.length } });

    steps.push({
      name: `${name} says that the cutoff is done`,
      next: isEntry ? next : withServer(next, name, { ...server, isClosed: true }),
    });
  }

  if (!knowsCutoff(server) || server.connections.Bo === 0) {
    return steps;
  }

  const isHere = server.connections.Bo === clients.Bo.connection;

  if (rules.cutoff === "removal") {
    const next = withServer(state, name, {
      ...server,
      connections: { ...server.connections, Bo: 0 },
    });

    steps.push({
      name: `${name} sends Bo away`,
      next: isHere && clients.Bo.at === name ? sendAway(next, server.known, rules) : next,
    });
  }

  const late = unanswered(rules, state, server, "Bo").filter(
    (entry) => !server.known.includes(entry) && !server.open?.entries.includes(entry),
  );

  if (rules.cutoff === "stop" && isHere && late.length > 0) {
    steps.push({
      name: `${name} refuses what came after the cutoff`,
      next: answer(state, server, late, "refused"),
    });
  }

  return steps;
};

const unanswered = (
  rules: Rules,
  { clients }: State,
  { connections }: UpServer,
  person: Person,
): ReadonlyArray<Entry> => {
  const { results, sent, answers } = clients[person];

  return Array.from({ length: rules.edits[person] }, (_, before) => before + 1)
    .filter((number) => {
      const message = messageOf(connections[person], number);

      return (
        results[number - 1] === "open" &&
        sent.includes(message) &&
        !answers.saved.includes(message) &&
        !answers.refused.includes(message)
      );
    })
    .map((number) => editOf(person, number));
};

const answersAgain = (rules: Rules, state: State, name: ServerName, server: UpServer): Steps =>
  people.flatMap((person) => {
    const connection = server.connections[person];

    const isHeard =
      !rules.has("the client ignores old connections") ||
      connection === state.clients[person].connection;

    if (!rules.has("the server knows an edit that comes again") || connection === 0 || !isHeard) {
      return [];
    }

    const waiting = unanswered(rules, state, server, person);
    const stored = waiting.filter((entry) => server.known.includes(entry));

    const refused = waiting.filter(
      (entry) => repeatsAtOnce(rules) && server.refused.includes(entry),
    );

    const passed = decidesAgain(rules)
      ? []
      : waiting.filter(
          (entry) =>
            !server.known.includes(entry) &&
            !refused.includes(entry) &&
            numberOf(entry) < highestOf(server.known, person),
        );

    if (stored.length + refused.length + passed.length === 0) {
      return [];
    }

    const isExact = rules.has("the server remembers exact numbers");

    return [
      {
        name: `${name} answers ${person} again`,
        next: answer(
          answer(answer(state, server, stored, "saved"), server, refused, "refused"),
          server,
          passed,
          isExact ? "refused" : "saved",
        ),
      },
    ];
  });

const decides = (rules: Rules, state: State, name: ServerName, server: UpServer): Steps => {
  if (server.open) {
    return [];
  }

  const mayDecide = (entry: Entry) =>
    !(rules.has("the server remembers its refusals") && server.refused.includes(entry)) &&
    isWaiting(rules, state, server, entry);

  const byAuthor = [
    ...people.map((person) =>
      Array.from({ length: rules.edits[person] }, (_, before) => editOf(person, before + 1)).filter(
        mayDecide,
      ),
    ),
    [cutoffEntry].filter(mayDecide),
  ];

  const alone = byAuthor.flat().map((entry) => [entry]);

  const pairs = byAuthor.flatMap((entries, at) =>
    entries.flatMap((entry) =>
      byAuthor
        .slice(at + 1)
        .flat()
        .map((other) => [entry, other]),
    ),
  );

  return [
    ...[...alone, ...pairs].map((entries) => ({
      name: `${name} decides ${entries.join(" and ")}`,
      next: decide(rules, state, name, server, entries),
    })),
    ...refuses(rules, state, name, server, byAuthor.flat()),
  ];
};

const isWaiting = (rules: Rules, state: State, server: UpServer, entry: Entry): boolean => {
  const { known, connections } = server;
  const person = authorOf(entry);

  if (person === null) {
    return (
      rules.cutoffIn === "log" &&
      rules.has("a cutoff is an entry") &&
      state.story.cutoff.tag === "asked" &&
      !known.includes(entry)
    );
  }

  const isKnown = rules.has("the server knows an edit that comes again") && known.includes(entry);

  if (isKnown || (person === "Bo" && knowsCutoff(server))) {
    return false;
  }

  const { sent } = state.clients[person];
  const number = numberOf(entry);

  if (!rules.has("the server ignores old connections")) {
    return (
      number > highestOf(known, person) && sent.some((message) => message.endsWith(`:${number}`))
    );
  }

  return (
    connections[person] !== 0 &&
    sent.includes(messageOf(connections[person], number)) &&
    (rules.has("edits are taken in order")
      ? number === nextOf(rules, server, person)
      : decidesAgain(rules) || number > highestOf(known, person))
  );
};

const decide = (
  rules: Rules,
  state: State,
  name: ServerName,
  server: UpServer,
  entries: ReadonlyArray<Entry>,
  refusals: ReadonlyArray<Refusal> = [],
): State => {
  const { journal } = state;
  const settled = [...entries, ...refusals.map(({ entry }) => entry)];

  const decided = withServer(state, name, {
    ...server,
    nextNumber: eachPerson((person) =>
      Math.max(
        server.nextNumber[person],
        ...numbersOf(settled, person).map((number) => number + 1),
      ),
    ),
    open: {
      entries,
      refusals,
      answer: null,
      isSentAgain: false,
      attempts: countsAttempts(rules) && entries.length > 0 ? 1 : 0,
    },
  });

  let next = sendRequest(decided, requestOf(server, entries));

  if (!server.known.every((entry, at) => entry === journal.log[at])) {
    next = slip(next, "a batch lands on another state than it was decided on");
  }

  if (!rules.has("an edit is saved only when it is stored")) {
    next = answer(next, server, entries, "saved");
  }

  if (entries.some((entry) => server.refused.includes(entry))) {
    next = slip(next, "a server changes its answer");
  }

  return !rules.has("a cutoff returns only when stored") && entries.includes(cutoffEntry)
    ? withStory(next, { cutoff: { tag: "returned", head: journal.log.length } })
    : next;
};

const refuses = (
  rules: Rules,
  state: State,
  name: ServerName,
  server: UpServer,
  waiting: ReadonlyArray<Entry>,
): Steps =>
  people.flatMap((person) => {
    const number = nextOf(rules, server, person);
    const entry = editOf(person, number);

    const isRepeated =
      rules.has("the server remembers its refusals") && server.refused.includes(entry);

    if (
      (state.story.left.refusal === 0 && !isRepeated) ||
      number < 1 ||
      number > rules.edits[person] ||
      !isWaiting(rules, state, server, entry)
    ) {
      return [];
    }

    const paid = isRepeated ? state : spend(state, "refusal");
    const refusal = { entry, connection: server.connections[person] };
    const step = `${name} refuses ${entry}${isRepeated ? " again" : ""}`;

    if (!rules.has("a refusal waits for the journal")) {
      const next = withServer(paid, name, {
        ...passOver(server, person, number),
        refused: [...server.refused, entry].toSorted(),
      });

      return [{ name: step, next: answer(next, server, [entry], "refused") }];
    }

    if (isRepeated && !rules.has("a repeated refusal waits for the journal")) {
      return [
        {
          name: step,
          next: refuse(paid, name, passOver(server, person, number), [refusal], rules),
        },
      ];
    }

    const others = waiting.filter((other) => authorOf(other) !== person);

    return [
      { name: step, next: decide(rules, paid, name, server, [], [refusal]) },
      ...others.map((other) => ({
        name: `${step} and decides ${other}`,
        next: decide(rules, paid, name, server, [other], [refusal]),
      })),
    ];
  });

const passOver = (server: UpServer, person: Person, number: number): UpServer => ({
  ...server,
  nextNumber: { ...server.nextNumber, [person]: number + 1 },
});
