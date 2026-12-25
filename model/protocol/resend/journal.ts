import { changeServer, slip, spend, stepDown, withJournal, withStory } from "./change.ts";
import type { Steps } from "./change.ts";
import { findIn, putBack, tell } from "./servers.ts";
import { serverNames } from "./state.ts";
import type { Copy, Entry, Open, Request, Rules, ServerName, State } from "./state.ts";

export const journalSteps = (rules: Rules, state: State): Steps => [
  ...state.journal.requests.flatMap((request) => commits(rules, state, request)),
  ...serverNames.flatMap((name) => renews(rules, state, name)),
  ...operatorSteps(state),
];

const waiterOf = (state: State, request: Request) => {
  for (const name of serverNames) {
    const server = state.servers[name];

    if (
      server.phase === "serving" &&
      server.open?.tag === "batch" &&
      JSON.stringify(server.open.request) === JSON.stringify(request)
    ) {
      return { name, open: server.open, looked: server.looked };
    }
  }

  return null;
};

const commits = (rules: Rules, state: State, request: Request): Steps => {
  const { journal } = state;
  const waiter = waiterOf(state, request);

  const arrived = withJournal(state, {
    requests: journal.requests.filter((each) => each !== request),
  });

  const name = `the journal gets the batch ${request.history}.${request.fence}.${request.head}`;
  const lost = waiter ? stepDown(arrived, waiter.name) : arrived;

  if (request.history !== journal.history || request.fence !== journal.fence) {
    return [{ name: `${name} and answers \`fenced\``, next: lost }];
  }

  if (request.head !== journal.log.length) {
    return [{ name: `${name} and answers \`conflict\``, next: lost }];
  }

  const known = request.madeAt.map((madeAt) => findIn(journal, madeAt));
  const isTwice = new Set(request.madeAt).size < request.madeAt.length;

  if (
    (isTwice || known.some((position) => position !== null)) &&
    rules.has("the journal stores no edit that it has")
  ) {
    return waiter ? hearsKnown(rules, arrived, waiter, known, name) : [{ name, next: arrived }];
  }

  const entries = request.madeAt.map((madeAt): Entry => `edit @${madeAt}`);
  const log = [...journal.log, ...entries];
  const stored = withJournal(arrived, { log });

  if (!waiter) {
    return [{ name, next: stored }];
  }

  const { messages, refused } = waiter.open;

  let told = changeServer(stored, waiter.name, {
    log,
    open: null,
    isCareful: false,
    looked: rules.has("nothing is stored between a look-up and the decision") ? [] : waiter.looked,
  });

  for (const message of messages) {
    const page = state.pages[message.page];
    const hasGivenUp = page?.view === "refused" || page?.view === "not in the log";

    if (page && hasGivenUp && page.connection > message.connection) {
      told = slip(told, "an edit is stored that its page has given up");
    }

    told = tell(rules, told, message, "saved");
  }

  return [{ name, next: refused ? tell(rules, told, refused, "refused") : told }];
};

const hearsKnown = (
  rules: Rules,
  arrived: State,
  waiter: { name: ServerName; open: Extract<Open, { tag: "batch" }> },
  known: ReadonlyArray<number | null>,
  step: string,
): Steps => {
  if (!rules.has("the journal names the edits that it has")) {
    return [];
  }

  const { messages } = waiter.open;

  const heard = slip(
    changeServer(arrived, waiter.name, { open: null, isCareful: true }),
    "a server learns only from `known` that the log has the edit",
  );

  let next = putBack(
    heard,
    messages.filter((_, at) => known[at] === null),
  );

  for (const [at, message] of messages.entries()) {
    if (known[at] !== null) {
      next = tell(rules, next, message, "saved");
    }
  }

  return [{ name: `${step} and answers \`known\``, next }];
};

const renews = (rules: Rules, state: State, name: ServerName): Steps => {
  const server = state.servers[name];

  if (server.phase === "down" || server.open?.tag !== "refusal") {
    return [];
  }

  const { journal } = state;
  const { message } = server.open;

  if (server.history !== journal.history || server.fence !== journal.fence) {
    return [];
  }

  const refused = [...new Set([...server.refused, message.number])].toSorted(
    (one, other) => one - other,
  );

  return [
    {
      name: `the claim of ${name} holds, and it refuses the edit of ${message.page}`,
      next: tell(rules, changeServer(state, name, { open: null, refused }), message, "refused"),
    },
  ];
};

const operatorSteps = (state: State): Steps => {
  const { journal, story } = state;
  const { left, oldCopy } = story;
  const steps: Array<Steps[number]> = [];

  const goesOn = (copy: Copy): State["journal"] => ({
    ...copy,
    history: journal.history + 1,
    backTo: [...journal.backTo, copy.log.length],
    requests: journal.requests,
  });

  if (left.oldCopy > 0) {
    const { requests: _, ...copy } = journal;

    steps.push({
      name: "a copy of the database stays behind",
      next: withStory(spend(state, "oldCopy"), { oldCopy: copy }),
    });
  }

  if (left.restore > 0 && oldCopy) {
    steps.push({
      name: `the operator restores the copy with ${oldCopy.log.length} entries`,
      next: { ...spend(state, "restore"), journal: goesOn(oldCopy) },
    });
  }

  if (left.goBack > 0) {
    for (let head = journal.start - 1; head < journal.log.length; head += 1) {
      steps.push({
        name: `the operator takes the canvas back to ${head}`,
        next: {
          ...spend(state, "goBack"),
          journal: goesOn({ ...journal, log: journal.log.slice(0, head) }),
        },
      });
    }
  }

  return steps;
};
