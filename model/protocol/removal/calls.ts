export const callGuards = [
  "a failed read supplies no bound",
  "an unreadable entry supplies no bound",
  "the question ends after five seconds",
  "an expired attempt cannot answer",
  "an independent request keeps its own record",
  "a retry keeps the first proven bound",
  "a retry renews the time outside",
  "an exact request needs no bound",
  "another id needs a bound",
  "another id needs a strictly later entry",
  "the same id needs the same kind",
  "fewer permissions cannot prove removal",
  "a later removal proves fewer permissions",
  "the canvas must match",
  "the person must match",
  "a restore separates histories",
  "a read-only permissions call adds no shut-out",
  "read-only removal has a distinct answer",
  "the retry waits for the older server",
  "an unanswered batch costs the room its claim",
  "a submitted batch comes before revocation",
  "the door closes before the first read",
  "agents share their person's shut-out",
  "a prior history cannot answer after restore",
  "a room reopening preserves an unanswered batch",
] as const;

export type CallGuard = (typeof callGuards)[number];

type Kind = "remove" | "reduce";

type Result = "not_yet" | "out here" | "revoked";

type Read = number | "failed" | "unreadable";

export interface Request {
  readonly canvas: string;
  readonly person: string;
  readonly history: number;
  readonly id: string;
  readonly kind: Kind;
}

interface Hold extends Request {
  readonly bound: number | null;
  readonly until: number;
}

interface Attempt {
  readonly name: string;
  readonly call: Request;
  readonly deadline: number;
  readonly readOnly: boolean;
  readonly stage: "asking" | "waiting" | Result;
  readonly proven: boolean;
}

export interface Calls {
  readonly now: number;
  readonly history: number;
  readonly quiet: boolean;
  readonly owns: boolean;
  readonly batchUntil: number | null;
  readonly holds: ReadonlyArray<Hold>;
  readonly attempts: ReadonlyArray<Attempt>;
}

export const initial: Calls = {
  now: 0,
  history: 1,
  quiet: true,
  owns: true,
  batchUntil: null,
  holds: [],
  attempts: [],
};

/** This gate can only deny access. Passing it says nothing about the pass itself. */
export const blocked = (
  state: Calls,
  socket: { readonly canvas: string; readonly person: string; readonly agent?: string },
  omit?: CallGuard,
): boolean =>
  state.holds.some(
    (hold) =>
      hold.canvas === socket.canvas &&
      hold.person ===
        (omit === "agents share their person's shut-out"
          ? (socket.agent ?? socket.person)
          : socket.person),
  );

export const canDecide = (state: Calls, omit?: CallGuard): boolean =>
  state.owns &&
  (state.batchUntil === null || omit === "a submitted batch comes before revocation") &&
  state.attempts.some((one) => one.stage === "waiting" && !one.proven && !one.readOnly);

export type Event =
  | {
      readonly type: "begin";
      readonly name: string;
      readonly call: Request;
      readonly readOnly?: boolean;
    }
  | { readonly type: "answer"; readonly name: string; readonly read: Read }
  | { readonly type: "stored"; readonly entry: Request; readonly position: number }
  | { readonly type: "advance"; readonly seconds: number }
  | { readonly type: "quiet" | "takeover" | "submit" | "acknowledge" | "restore" | "reopen" };

const same = (a: Request, b: Request): boolean =>
  a.canvas === b.canvas &&
  a.person === b.person &&
  a.history === b.history &&
  a.id === b.id &&
  a.kind === b.kind;

const counts = (hold: Hold, entry: Request, position: number, omit?: CallGuard): boolean => {
  if (
    (hold.canvas !== entry.canvas && omit !== "the canvas must match") ||
    (hold.person !== entry.person && omit !== "the person must match") ||
    (hold.history !== entry.history && omit !== "a restore separates histories")
  ) {
    return false;
  }

  if (hold.id === entry.id) {
    return (
      (hold.kind === entry.kind || omit === "the same id needs the same kind") &&
      (omit !== "an exact request needs no bound" || hold.bound !== null)
    );
  }

  if (hold.bound === null) {
    return omit === "another id needs a bound";
  }

  if (
    position < hold.bound ||
    (position === hold.bound && omit !== "another id needs a strictly later entry")
  ) {
    return false;
  }

  if (hold.kind === entry.kind) {
    return true;
  }

  return entry.kind === "remove"
    ? omit !== "a later removal proves fewer permissions"
    : omit === "fewer permissions cannot prove removal";
};

const begin = (
  state: Calls,
  { call, name, readOnly = false }: Extract<Event, { type: "begin" }>,
  omit?: CallGuard,
): Calls => {
  const attempt: Attempt = {
    name,
    call,
    readOnly,
    deadline: state.now + 5,
    stage: "asking",
    proven: false,
  };

  const attempts = [...state.attempts, attempt];

  if (
    omit === "the door closes before the first read" ||
    (readOnly && call.kind === "reduce" && omit !== "a read-only permissions call adds no shut-out")
  ) {
    return { ...state, attempts };
  }

  const prior = state.holds.find((one) => same(one, call));

  const until =
    prior && omit === "a retry renews the time outside" ? prior.until : state.now + 61 * 60;

  const hold: Hold = { ...call, bound: prior?.bound ?? null, until };

  return { ...state, attempts, holds: [...state.holds.filter((one) => !same(one, call)), hold] };
};

const answer = (
  state: Calls,
  event: Extract<Event, { type: "answer" }>,
  omit?: CallGuard,
): Calls => {
  const attempt = state.attempts.find((one) => one.name === event.name);

  if (!attempt || (attempt.stage !== "asking" && omit !== "an expired attempt cannot answer")) {
    return state;
  }

  const { call, readOnly } = attempt;

  const fallback =
    (event.read === "failed" && omit === "a failed read supplies no bound") ||
    (event.read === "unreadable" && omit === "an unreadable entry supplies no bound");

  const position =
    event.read === "failed" || event.read === "unreadable" ? (fallback ? 4 : null) : event.read;

  const stage = position === null || (readOnly && call.kind === "reduce") ? "not_yet" : "waiting";

  const attempts = state.attempts.map((one): Attempt =>
    one === attempt ? { ...one, stage } : one,
  );

  const holds = state.holds.map((hold) => {
    if (position === null || !same(hold, call) || (readOnly && call.kind === "reduce")) {
      return hold;
    }

    return {
      ...hold,
      bound: omit === "a retry keeps the first proven bound" ? position : (hold.bound ?? position),
    };
  });

  return { ...state, holds, attempts };
};

const step = (state: Calls, event: Event, omit?: CallGuard): Calls => {
  switch (event.type) {
    case "begin":
      return begin(state, event, omit);
    case "answer":
      return answer(state, event, omit);
    case "stored": {
      if (event.entry.history !== state.history) {
        return state;
      }

      const proven = state.holds.filter((hold) => counts(hold, event.entry, event.position, omit));

      const holds =
        omit === "an independent request keeps its own record" && proven.length > 0
          ? []
          : state.holds.filter((hold) => !proven.includes(hold));

      const attempts = state.attempts.map((one) =>
        proven.some((hold) => same(hold, one.call)) ? { ...one, proven: true } : one,
      );

      return { ...state, holds, attempts };
    }

    case "advance": {
      const now = state.now + event.seconds;

      const lost =
        state.batchUntil !== null &&
        now >= state.batchUntil &&
        omit !== "an unanswered batch costs the room its claim";

      const attempts = state.attempts.map((one): Attempt => {
        if (
          (lost && (one.stage === "waiting" || one.stage === "asking")) ||
          (one.stage === "asking" &&
            now >= one.deadline &&
            omit !== "the question ends after five seconds")
        ) {
          return { ...one, stage: "not_yet" };
        }

        return one;
      });

      return {
        ...state,
        now,
        attempts,
        owns: state.owns && !lost,
        holds: state.holds.filter((one) => one.until > now),
      };
    }

    case "takeover":
      return { ...state, quiet: false };
    case "quiet":
      return { ...state, quiet: true };
    case "submit":
      return { ...state, batchUntil: state.now + 5 };
    case "acknowledge":
      return { ...state, batchUntil: null };
    case "restore":
      return {
        ...state,
        history: state.history + 1,
        attempts: state.attempts.map((one): Attempt =>
          (one.stage === "asking" || one.stage === "waiting") &&
          omit !== "a prior history cannot answer after restore"
            ? { ...one, stage: "not_yet" }
            : one,
        ),
      };
    case "reopen":
      return {
        ...state,
        owns: true,
        batchUntil:
          state.owns && omit !== "a room reopening preserves an unanswered batch"
            ? state.batchUntil
            : null,
      };
  }
};

export const apply = (state: Calls, event: Event, omit?: CallGuard): Calls => {
  const next = step(state, event, omit);

  if (
    !next.owns ||
    (!next.quiet && omit !== "the retry waits for the older server") ||
    (next.batchUntil !== null && omit !== "a submitted batch comes before revocation")
  ) {
    return next;
  }

  return {
    ...next,
    attempts: next.attempts.map((one): Attempt => {
      if (one.stage !== "waiting") {
        return one;
      }

      if (one.readOnly) {
        return {
          ...one,
          stage: omit === "read-only removal has a distinct answer" ? "revoked" : "out here",
        };
      }

      return one.proven ? { ...one, stage: "revoked" } : one;
    }),
  };
};
