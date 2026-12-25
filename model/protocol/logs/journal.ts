import {
  returnRemoval,
  slip,
  spend,
  stepDown,
  take,
  tell,
  withJournal,
  withServer,
  withStory,
} from "./change.ts";
import type { Steps } from "./change.ts";
import { answers } from "./people.ts";
import { nameOf, waiterOf } from "./state.ts";
import type { Batch, Request, Rules, ServerName, State } from "./state.ts";

export const journalSteps = (rules: Rules, state: State): Steps => [
  ...state.journal.requests.flatMap((request) => runs(rules, state, request)),
  ...copies(rules, state),
];

const copies = (rules: Rules, state: State): Steps => {
  const { journal, story } = state;
  const { history, earlier, fence, logs } = journal;
  const steps: Array<Steps[number]> = [];

  if (story.left.oldCopy > 0) {
    steps.push({
      name: "a copy of the database stays behind",
      next: withStory(spend(state, "oldCopy"), { oldCopy: { history, earlier, fence, logs } }),
    });
  }

  if (story.left.restore > 0 && story.oldCopy) {
    const { oldCopy } = story;

    const kept = rules.has("a restore keeps the histories of the database that it replaces")
      ? [...earlier, history]
      : [];

    const before = new Set([...oldCopy.earlier, oldCopy.history, ...kept]);

    steps.push({
      name: "somebody restores the older copy",
      next: withJournal(spend(state, "restore"), {
        ...oldCopy,
        history: history + 1,
        earlier: [...before].toSorted((one, other) => one - other),
        last: { canvas: null, page: null },
        replaced: [...journal.replaced, logs.page],
      }),
    });
  }

  return steps;
};

const runs = (rules: Rules, state: State, request: Request): Steps => {
  const { journal } = state;
  const arrived = take(state, request);
  const name = `the journal gets ${nameOf(request)}`;

  const isOwned =
    (request.history === journal.history ||
      !rules.has("every log checks the history of the canvas")) &&
    (request.fence === journal.fence || !rules.has("every log checks the fence of the canvas"));

  if (!isOwned && !request.isChecked) {
    return lost(rules, arrived, request, `${name} and answers fenced`, true);
  }

  if (!request.isChecked && !rules.has("the fence is checked under the lock")) {
    const requests = [...arrived.journal.requests, { ...request, isChecked: true, copies: 1 }];

    return [
      {
        name: `the journal checks the fence of ${nameOf(request)}`,
        next: withJournal(arrived, { requests }),
      },
    ];
  }

  if (journal.last[request.log] === nameOf(request)) {
    return stored(arrived, request, name);
  }

  if (journal.logs[request.log].length !== request.head) {
    return lost(rules, arrived, request, `${name} and answers conflict`, false);
  }

  return [
    ...stored(store(arrived, request), request, name),
    ...(request.entry === "removal" && state.story.left.failure > 0
      ? [
          {
            name: `${name} and answers failed`,
            next: turnedDown(rules, spend(arrived, "failure"), request),
          },
        ]
      : []),
  ];
};

const turnedDown = (rules: Rules, state: State, batch: Batch): State => {
  const waiter = waiterOf(state, batch);
  const server = waiter && state.servers[waiter];

  return !server ||
    server.phase === "down" ||
    rules.has("a removal that the database turns down is sent again")
    ? state
    : withServer(state, waiter, {
        ...server,
        isDoorClosed: false,
        open: { ...server.open, canvas: null },
      });
};

const store = (state: State, { log, entry, ...batch }: Request): State => {
  const { journal, saves } = state;

  const next = withJournal(state, {
    logs: { ...journal.logs, [log]: [...journal.logs[log], entry] },
    last: { ...journal.last, [log]: nameOf({ ...batch, log, entry }) },
  });

  if (entry === "removal") {
    return next;
  }

  const isLate = saves[entry].history !== journal.history;
  const late = isLate ? slip(next, "a save from before a restore is stored") : next;

  if (saves[entry].hasOldPass) {
    return slip(late, "what was removed or stopped before a restore saves after it");
  }

  return entry === "Ann" && journal.logs.canvas.includes("removal")
    ? slip(late, "a save of a removed person is stored")
    : late;
};

const lost = (rules: Rules, state: State, batch: Batch, step: string, isFenced: boolean): Steps => {
  const waiter = waiterOf(state, batch);

  if (!waiter) {
    return [{ name: step, next: state }];
  }

  const server = state.servers[waiter];
  const open = isFenced && server.phase !== "down" ? server.open : null;

  const kept =
    (rules.has("a new fence never goes on an old decision") ? null : (open?.page ?? null)) ??
    (rules.has("a new fence never goes on an old removal") ? null : (open?.canvas ?? null));

  return [{ name: step, next: stepDown(state, waiter, kept) }, ...answerIsLost(state, step)];
};

const answerIsLost = (state: State, step: string): Steps =>
  state.story.left.lostAnswer > 0
    ? [{ name: `${step}. The server does not hear it`, next: spend(state, "lostAnswer") }]
    : [];

const stored = (state: State, batch: Batch, step: string): Steps => {
  const waiter = waiterOf(state, batch);

  return waiter
    ? [...confirms(state, waiter, batch, step), ...answerIsLost(state, step)]
    : [{ name: step, next: state }];
};

const confirms = (state: State, name: ServerName, { log, entry }: Batch, step: string): Steps => {
  const server = state.servers[name];

  if (server.phase === "down") {
    return [];
  }

  const next = {
    ...server,
    known: { ...server.known, [log]: [...server.known[log], entry] },
    open: { ...server.open, [log]: null },
  };

  if (entry !== "removal") {
    return answers(withServer(state, name, next), entry, "saved", step);
  }

  const removed = withServer(state, name, {
    ...next,
    isDoorClosed: false,
    waiting: next.waiting.filter((person) => person !== "Ann"),
  });

  const isWaiting = next.waiting.includes("Ann") || next.open.page?.entry === "Ann";
  const told = isWaiting ? tell(removed, "Ann", "not saved") : removed;

  return [
    { name: `${step}. The removal returns`, next: returnRemoval(told, next) },
    ...(state.story.left.lostAnswer > 0
      ? [{ name: `${step}. The caller does not hear it`, next: spend(told, "lostAnswer") }]
      : []),
  ];
};
