import { changeServer, slip, spend, stepDown, withJournal, withStory } from "./change.ts";
import type { Steps } from "./change.ts";
import { findIn, putBack, tell } from "./servers.ts";
import { pageNames, serverNames } from "./state.ts";
import type { Copy, Entry, Request, Rules, ServerName, State } from "./state.ts";

export const journalSteps = (rules: Rules, state: State): Steps => [
  ...state.journal.requests.flatMap((request) => commits(rules, state, request)),
  ...serverNames.flatMap((name) => renews(rules, state, name)),
  ...operatorSteps(state),
  ...standbySteps(rules, state),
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

  const isChecked = rules.has("the journal takes a batch only from the owner");

  if (isChecked && (request.history !== journal.history || request.fence !== journal.fence)) {
    return [{ name: `${name} and answers \`fenced\``, next: lost }];
  }

  if (journal.unsure) {
    return [];
  }

  if (isChecked && request.head !== journal.log.length) {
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

  if (rules.hasStandby) {
    return [
      { name: `${name}, but no standby has it`, next: withJournal(stored, { unsure: request }) },
    ];
  }

  return [{ name, next: waiter ? hearsStored(rules, stored, waiter) : stored }];
};

type Waiter = NonNullable<ReturnType<typeof waiterOf>>;

const hearsStored = (
  rules: Rules,
  state: State,
  { name, open: { messages, refused }, looked }: Waiter,
): State => {
  let told = changeServer(state, name, {
    log: state.journal.log,
    open: null,
    isCareful: false,
    looked:
      rules.looksBeside || !rules.has("a look-up counts only with what the server has stored since")
        ? looked
        : [],
  });

  for (const message of messages) {
    const page = state.pages[message.page];
    const hasGivenUp = page?.view === "refused" || page?.view === "not in the log";

    if (page && hasGivenUp && page.connection > message.connection) {
      told = slip(told, "an edit is stored that its page has given up");
    }

    told = tell(rules, told, message, "saved");
  }

  return refused ? tell(rules, told, refused, "refused") : told;
};

const standbySteps = (rules: Rules, state: State): Steps => {
  const { journal, story } = state;
  const { unsure } = journal;

  if (!unsure) {
    return [];
  }

  const waiter = waiterOf(state, unsure);
  const confirmed = withJournal(state, { unsure: null });

  const steps = [
    {
      name: "a standby has the batch",
      next: waiter ? hearsStored(rules, confirmed, waiter) : confirmed,
    },
  ];

  if (story.left.failover === 0) {
    return steps;
  }

  const isLost = pageNames.some((name) => state.pages[name]?.view === "saved");

  const promoted = withJournal(spend(state, "failover"), {
    log: journal.log.slice(0, unsure.head),
    unsure: null,
    requests: [...journal.requests, unsure],
  });

  return [
    ...steps,
    {
      name: "the primary is gone, and the standby takes its place",
      next: isLost
        ? slip(promoted, "an edit that a page calls saved is gone with the primary")
        : promoted,
    },
  ];
};

const hearsKnown = (
  rules: Rules,
  arrived: State,
  { name, open: { messages } }: Pick<Waiter, "name" | "open">,
  known: ReadonlyArray<number | null>,
  step: string,
): Steps => {
  if (!rules.has("the journal names the edits that it has")) {
    return [];
  }

  const heard = slip(
    changeServer(arrived, name, { open: null, isCareful: true }),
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

  const holds = server.history === journal.history && server.fence === journal.fence;

  if (!holds && rules.has("a server refuses only while its claim holds")) {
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
    unsure: null,
  });

  if (left.oldCopy > 0) {
    const { requests: _, unsure: __, ...copy } = journal;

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
