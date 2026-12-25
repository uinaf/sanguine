import type { Step } from "../search.ts";
import { answer, slip, spend, stepDown, withJournal, withServer, withStory } from "./change.ts";
import { giveUpBatch, refuseBatch, takeBack } from "./servers.ts";
import { authorOf, batchOf, waiterOf } from "./state.ts";
import type { Journal, Request, Rules, ServerName, State, UpServer } from "./state.ts";

type Answer = "stored" | "sameBatch" | "fenced" | "closed" | "conflict";

export const journalSteps = (rules: Rules, state: State): ReadonlyArray<Step<State>> => [
  ...state.journal.requests.flatMap((request, at) => runs(rules, state, request, at)),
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
  const { batch } = request;
  const steps: Array<Step<State>> = [];

  steps.push({
    name: `the journal gets batch ${batch}`,
    next: waiter ? hear(rules, stored, waiter, result) : stored,
  });

  if (waiter && left.lostAnswer > 0) {
    steps.push({
      name: `the journal gets batch ${batch}, but the answer is lost`,
      next: spend(stored, "lostAnswer"),
    });
  }

  if (left.failure > 0) {
    const failed = spend(arrived, "failure");

    steps.push({
      name: `the journal fails with batch ${batch}`,
      next: waiter ? hearFailed(rules, failed, waiter) : failed,
    });

    if (waiter && left.lostAnswer > 0) {
      steps.push({
        name: `the journal fails with batch ${batch}, but the answer is lost`,
        next: spend(failed, "lostAnswer"),
      });
    }
  }

  return steps;
};

const check = (rules: Rules, journal: Journal, request: Request): Answer => {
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
  const attempts = open.attempts - 1;

  return attempts === 0 || !rules.has("every attempt must fail before a refusal")
    ? withServer(
        answer(state, server, open.entries, "refused"),
        name,
        refuseBatch(server, open.entries),
      )
    : withServer(state, name, { ...server, open: { ...open, attempts } });
};
