import type { Step } from "../search.ts";
import {
  answer,
  refuse,
  sendRequest,
  slip,
  spend,
  stepDown,
  withJournal,
  withServer,
  withStory,
} from "./change.ts";
import { giveUpBatch, nameOf, requestOf, takeBack } from "./servers.ts";
import { authorOf, batchOf, serverNames, waiterOf } from "./state.ts";
import type {
  Answer,
  Entry,
  Journal,
  Refusal,
  Request,
  Rules,
  ServerName,
  State,
  UpServer,
} from "./state.ts";

export const journalSteps = (rules: Rules, state: State): ReadonlyArray<Step<State>> => [
  ...state.journal.requests.flatMap((request, at) => runs(rules, state, request, at)),
  ...hears(rules, state),
  ...cutoffSteps(rules, state),
];

const cutoffSteps = (rules: Rules, state: State): ReadonlyArray<Step<State>> => {
  const { journal, story } = state;

  if (rules.cutoff !== "none" && story.cutoff.tag === "none") {
    return [
      {
        name: "somebody asks for the cutoff",
        next: withStory(state, { cutoff: { tag: "asked" } }),
      },
    ];
  }

  return rules.cutoffIn === "journal" && story.cutoff.tag === "asked"
    ? [
        {
          name: "the journal closes the door",
          next: withStory(withJournal(state, { isClosed: true }), {
            cutoff: { tag: "returned", head: journal.log.length },
          }),
        },
      ]
    : [];
};

const runs = (
  rules: Rules,
  state: State,
  request: Request,
  at: number,
): ReadonlyArray<Step<State>> => {
  const waiter = waiterOf(state, request);
  const { left } = state.story;

  const arrived = withJournal(state, {
    requests: state.journal.requests.with(at, { ...request, copies: request.copies - 1 }),
  });

  const result = check(rules, state.journal, request);
  const stored = result === "stored" ? store(arrived, request) : arrived;
  const what = nameOf(request.batch, request.entries);
  const steps: Array<Step<State>> = [];

  const add = (name: string, next: State, heard: (waiter: ServerName) => State) => {
    steps.push({ name, next: waiter ? heard(waiter) : next });

    if (waiter && left.lostAnswer > 0) {
      steps.push({ name: `${name}, but the answer is lost`, next: spend(next, "lostAnswer") });
    }
  };

  if (result !== "stored" || left.tooLarge !== Infinity) {
    add(`the journal gets ${what}`, stored, (name) => reply(rules, stored, name, result));
  }

  const isOldClaim = request.fence < state.journal.fence;

  if (
    request.entries.length === 0 &&
    isOldClaim &&
    !rules.has("an old primary cannot answer `renew`")
  ) {
    add(`an old primary answers ${what}`, arrived, (name) => reply(rules, arrived, name, "held"));
  }

  if (left.failure > 0) {
    const failed = spend(arrived, "failure");
    add(`the journal fails with ${what}`, failed, (name) => hearFailed(rules, failed, name));
  }

  if (left.tooLarge > 0 && request.entries.length > 0) {
    const refused = spend(arrived, "tooLarge");

    add(`the journal finds ${what} too large`, refused, (name) =>
      hearTooLarge(rules, refused, name),
    );
  }

  return steps;
};

const reply = (rules: Rules, state: State, name: ServerName, result: Answer): State => {
  const { server, open } = waiting(state, name);

  return open.refusals.length === 0
    ? hear(rules, state, name, result)
    : withServer(state, name, { ...server, open: { ...open, answer: open.answer ?? result } });
};

const hears = (rules: Rules, state: State): ReadonlyArray<Step<State>> =>
  serverNames.flatMap((name) => {
    const server = state.servers[name];

    return server.phase === "serving" && server.open?.answer
      ? [
          {
            name: `${name} hears the answer to ${nameOf(batchOf(server), server.open.entries)}`,
            next: hearWithRefusals(rules, state, name, server.open.answer),
          },
        ]
      : [];
  });

const hearWithRefusals = (rules: Rules, state: State, name: ServerName, result: Answer): State => {
  const { server, open } = waiting(state, name);

  if (result === "held") {
    return refuse(state, name, giveUpBatch(server), open.refusals, rules);
  }

  if (result === "stored" || result === "sameBatch") {
    const next = confirm(state, name);
    const confirmed = next.servers[name];

    return confirmed.phase === "serving"
      ? refuse(next, name, confirmed, open.refusals, rules)
      : next;
  }

  return stepDown(state, name);
};

const check = (rules: Rules, journal: Journal, request: Request): Answer => {
  if (request.entries.length === 0) {
    return request.fence < journal.fence ? "fenced" : "held";
  }

  for (const step of rules.checks) {
    if (
      step === "fence" &&
      rules.has("the journal checks the fence") &&
      request.fence < journal.fence
    ) {
      return "fenced";
    }

    if (
      step === "sameBatch" &&
      rules.has("the journal knows its last batch") &&
      request.batch === journal.lastBatch
    ) {
      return "sameBatch";
    }

    if (
      step === "closed" &&
      rules.cutoffIn === "journal" &&
      rules.has("the journal checks the closed door") &&
      request.isClosed !== journal.isClosed
    ) {
      return "closed";
    }

    if (
      step === "head" &&
      rules.has("the journal checks the head") &&
      request.expectedHead !== journal.log.length
    ) {
      return "conflict";
    }
  }

  return "stored";
};

const store = (state: State, { batch, fence, expectedHead, entries }: Request): State => {
  const { journal } = state;
  const next = withJournal(state, { log: [...journal.log, ...entries], lastBatch: batch });
  const isLate = fence < journal.fence;
  const isElsewhere = expectedHead !== journal.log.length;
  const late = isLate ? slip(next, "a late write is stored") : next;

  return isElsewhere ? slip(late, "a batch lands on another state than it was decided on") : late;
};

const waiting = (state: State, name: ServerName) => {
  const server = state.servers[name];

  if (server.phase !== "serving" || !server.open) {
    throw new Error(`${name} waits for no answer`);
  }

  return { server, open: server.open };
};

const confirm = (state: State, name: ServerName): State => {
  const { server, open } = waiting(state, name);

  return withServer(answer(state, server, open.entries, "saved"), name, {
    ...server,
    known: [...server.known, ...open.entries],
    open: null,
    decision: 0,
  });
};

const hear = (rules: Rules, state: State, name: ServerName, result: Answer): State => {
  const { server, open } = waiting(state, name);

  switch (result) {
    case "stored":
    case "sameBatch":
      return confirm(state, name);
    case "held":
      return withServer(state, name, giveUpBatch(server));
    case "fenced":
      return stepDown(
        rules.has("fenced is unknown") ? state : answer(state, server, open.entries, "refused"),
        name,
      );
    case "conflict":
      return hearConflict(rules, state, name);
    case "closed": {
      const ofBo = open.entries.filter((entry) => authorOf(entry) === "Bo");
      const others = open.entries.filter((entry) => authorOf(entry) !== "Bo");
      const isClosed = state.journal.isClosed;
      const next: UpServer = { ...giveUpBatch(takeBack(server, others)), isClosed };

      return withServer(answer(state, server, ofBo, "refused"), name, next);
    }
  }
};

const hearConflict = (rules: Rules, state: State, name: ServerName): State => {
  const { server, open } = waiting(state, name);
  const { log, lastBatch } = state.journal;

  if (!rules.has("conflict is unknown")) {
    return withServer(answer(state, server, open.entries, "refused"), name, {
      ...server,
      known: log,
      open: null,
      decision: 0,
    });
  }

  const isOurs = lastBatch === batchOf(server);

  return isOurs || !rules.has("an owner looks for its batch in the log")
    ? confirm(state, name)
    : stepDown(state, name);
};

const hearFailed = (rules: Rules, state: State, name: ServerName): State => {
  const { server, open } = waiting(state, name);
  const attempts = Math.max(0, open.attempts - 1);

  if (rules.has("unavailable refuses nothing")) {
    return withServer(state, name, { ...server, open: { ...open, attempts } });
  }

  return attempts === 0 || !rules.has("every attempt must fail before a refusal")
    ? refuse(state, name, giveUpBatch(server), refusalsOf(server, open.entries), rules)
    : withServer(state, name, { ...server, open: { ...open, attempts } });
};

const refusalsOf = (
  { connections }: UpServer,
  entries: ReadonlyArray<Entry>,
): ReadonlyArray<Refusal> =>
  entries.flatMap((entry) => {
    const person = authorOf(entry);

    return person === null ? [] : [{ entry, connection: connections[person] }];
  });

const hearTooLarge = (rules: Rules, state: State, name: ServerName): State => {
  const { server, open } = waiting(state, name);
  const attempts = open.attempts - 1;

  if (attempts > 0 && rules.has("every attempt must fail before a refusal")) {
    return rules.has("an unsure batch that is too large ends the claim")
      ? stepDown(state, name)
      : withServer(state, name, { ...server, open: { ...open, attempts } });
  }

  const next = giveUpBatch(server);
  const refusals = [...open.refusals, ...refusalsOf(server, open.entries)];

  if (!rules.has("too large waits for the journal")) {
    return refuse(state, name, next, refusals, rules);
  }

  const asking: UpServer = {
    ...next,
    open: { entries: [], refusals, answer: null, isSentAgain: false, attempts: 0 },
  };

  return sendRequest(withServer(state, name, asking), requestOf(asking, []));
};
