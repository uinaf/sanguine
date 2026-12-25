import { isOwned, life, nameOf, processOf, serverNames } from "./state.ts";
import type { Answer, Budget, Call, Client, Owner, Rules, Server, ServerName, State } from "./state.ts";

export type Asking = Extract<Server, { readonly phase: "asking" }>;

export const spend = (state: State, fault: keyof Budget): State => ({
  ...state,
  left: { ...state.left, [fault]: state.left[fault] - 1 },
});

export const withServer = (state: State, name: ServerName, server: Server): State => ({
  ...state,
  servers: { ...state.servers, [name]: server },
});

export const withClient = (state: State, change: Partial<Client>): State => ({
  ...state,
  client: { ...state.client, ...change },
});

export const withoutConnections = (state: State, name: ServerName): State =>
  state.client.at === name ? withClient(state, { at: "offline" }) : state;

/** The first number that nobody remembers, so that equal states stay equal. */
export const newId = ({ row, calls, answers, givenBack }: State, process: string): string => {
  const known = new Set([
    row.claim,
    givenBack,
    ...calls.map((call) => (call.kind === "claim" ? call.id : null)),
    ...answers.map(({ id }) => id),
  ]);

  for (let number = 1; ; number += 1) {
    const id = `${process}.${number}`;

    if (!known.has(id)) {
      return id;
    }
  }
};

export const askingOf = (state: State, name: ServerName, run: number): Asking => ({
  phase: "asking",
  run,
  id: newId(state, `${name}${run}`),
  hasAsked: false,
  read: "nothing yet",
  again: null,
});

/** The server lost its claim. It drops what is open, closes its connections and asks again. */
export const stepDown = (state: State, name: ServerName, run: number): State =>
  withServer(
    withoutOther(withoutConnections(state, name), name),
    name,
    askingOf(state, name, run),
  );

/** Nobody looks at the second canvas any more when A stops or has other work. */
export const withoutOther = (state: State, name: ServerName): State =>
  name === "A" ? { ...state, otherLeft: null } : state;

const becomesOwner = (
  { has }: Rules,
  state: State,
  name: ServerName,
  { run, read }: Asking,
  { history, fence }: Extract<Answer, { tag: "claimed" }>,
): State => {
  const { row } = state;

  if (row.history !== history || row.fence !== fence) {
    return stepDown(state, name, run);
  }

  const log = has("a server claims before it reads") || read === "nothing yet" ? row.stored : read;

  return withServer(state, name, {
    phase: "owner",
    run,
    history,
    fence,
    hasExtended: true,
    knowsEdit: log !== null,
    batch: null,
  });
};

/** What a server does with the answer to its call. Null is no answer in time. */
export const hear = (
  rules: Rules,
  state: State,
  name: ServerName,
  call: Call,
  answer: Answer | null,
  isLate = false,
): State => {
  const server = state.servers[name];

  const isIgnored = isLate && !rules.has("a server takes an answer that comes late");

  if (processOf(name, server) !== call.by || isIgnored) {
    return state;
  }

  if (server.phase === "asking" && call.kind === "claim") {
    if (answer === null) {
      return withServer(state, name, { ...server, hasAsked: true });
    }

    if (answer.tag === "claimed") {
      return becomesOwner(rules, state, name, server, answer);
    }

    const living = answer.tag === "held" ? answer.living : null;

    const isOwn =
      living?.by === call.by &&
      rules.has("a server that hears of its own claim asks again with its fence");

    if (isOwn) {
      const { history, fence } = living;

      return withServer(state, name, {
        ...server,
        hasAsked: false,
        read: "nothing yet",
        id: newId(state, call.by),
        again: { history, fence },
      });
    }

    return server.id === call.id
      ? withServer(state, name, {
          ...server,
          hasAsked: !isLate || server.hasAsked,
          read: "nothing yet",
          id: newId(state, call.by),
          again: null,
        })
      : state;
  }

  const isAboutThis =
    call.kind !== "claim" && isOwner(server) && server.history === call.history && server.fence === call.fence;

  return isOwner(server) &&
    (isAboutThis || !rules.has("a server ignores answers about an older fence"))
    ? ownerHears(state, name, server, call, answer)
    : state;
};

export const isOwner = (server: Server): server is Owner => "hasExtended" in server;

const ownerHears = (
  state: State,
  name: ServerName,
  server: Owner,
  call: Call,
  answer: Answer | null,
): State => {
  if (call.kind === "extend") {
    return answer?.tag === "lost"
      ? stepDown(state, name, server.run)
      : withServer(state, name, { ...server, hasExtended: true });
  }

  if (call.kind !== "commit") {
    return state;
  }

  if (answer === null) {
    return withServer(state, name, { ...server, batch: call.what });
  }

  if (answer.tag !== "stored") {
    return stepDown(state, name, server.run);
  }

  const knowsEdit = server.knowsEdit || call.what === "edit";

  return withServer(state, name, { ...server, knowsEdit, batch: null });
};

const isAsking = ({ servers }: State): boolean =>
  serverNames.some((name) => servers[name].phase === "asking");

/** What this step does to the time in which somebody has to own the canvas again. */
export const timed = (before: State, after: State, extra = 0): State => {
  if (isOwned(after)) {
    return after.wait === null ? after : { ...after, wait: null };
  }

  const { row, wait } = after;
  const lock = row.lock ? row.lock.left + life : 0;
  const start = Math.max(1, row.left) + lock;
  const isNew = isOwned(before) || wait === null;

  return { ...after, wait: (isNew ? start : wait) + extra };
};

const isBusy = (state: State): boolean =>
  state.row.lock?.left === 0 ||
  state.answers.some(({ isDue }) => isDue) ||
  serverNames.some((name) => {
    const server = state.servers[name];

    if (server.phase === "asking") {
      return !server.hasAsked;
    }

    return (server.phase === "owner" || server.phase === "closing") && !server.hasExtended;
  });

const later = (server: Server): Server => {
  if (server.phase === "asking") {
    return { ...server, hasAsked: false };
  }

  return isOwner(server) ? { ...server, hasExtended: false } : server;
};

/** The next tick, or null while a server still has something to do in this one. */
export const tick = ({ slow }: Rules, state: State, late: string): State | null => {
  if (isBusy(state)) {
    return null;
  }

  const { row, servers, otherLeft, wait, answers } = state;
  const isLost = otherLeft === 0;
  const lock = row.lock && { ...row.lock, left: row.lock.left - 1 };
  const isLate = wait === 0 && isAsking(state);

  return {
    ...state,
    row: { ...row, left: Math.max(0, row.left - 1), lock },
    servers: { A: later(servers.A), B: later(servers.B) },
    answers: answers.map((one) => (nameOf(one.to) === slow ? { ...one, isDue: true } : one)),
    otherLeft: otherLeft === null || isLost ? otherLeft : otherLeft - 1,
    wait: wait === null || !isAsking(state) ? wait : Math.max(0, wait - 1),
    broken: isLate ? (state.broken ?? late) : state.broken,
  };
};
