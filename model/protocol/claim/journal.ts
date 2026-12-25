import { life, nameOf } from "./state.ts";
import type { Answer, Call, Rules, State } from "./state.ts";

export const promises = {
  other: "nobody ends the claim of another server by giving back",
  free: "a canvas that was given back stays free until somebody asks for it",
  itself: "a server never hears `held` about itself",
  quiet: "a server sends nothing after it gave back",
  saved: "what was saved stays saved",
  refused: "a stored edit is never refused",
  stop: "a claim for a Stop is taken by nobody until the Stop is stored",
  time: "somebody owns the canvas again in time",
  second: "a canvas that hangs costs no other canvas its claim",
} as const;

export interface Done {
  readonly state: State;
  readonly answer: Answer;
}

const breaking = (state: State, promise: string): State => ({
  ...state,
  broken: state.broken ?? promise,
});

/** A call that waits for the lock of the row. */
export const mustWait = ({ has }: Rules, { row }: State, call: Call): boolean =>
  row.lock !== null && (call.kind !== "extend" || !has("extending skips a locked row"));

/** One transaction, under the lock of the row and with the clock of the database. */
export const perform = (rules: Rules, state: State, call: Call): Done => {
  switch (call.kind) {
    case "claim":
      return claim(rules, state, call);
    case "extend":
      return extend(rules, state, call);
    case "giveBack":
      return giveBack(rules, state, call);
    case "commit":
      return commit(state, call);
  }
};

const claim = (
  { has }: Rules,
  state: State,
  { by, id, isForStop, again }: Extract<Call, { kind: "claim" }>,
): Done => {
  const { row } = state;
  const { history, fence } = row;

  if (has("the row keeps the id of the claim") && row.claim === id) {
    return row.isClaimNewest
      ? {
          state: { ...state, row: { ...row, left: life } },
          answer: { tag: "claimed", history, fence },
        }
      : { state, answer: { tag: "held", living: null } };
  }

  const isFree = row.owner === null || row.left === 0;
  const isKept = row.isForStop && has("a claim for a Stop is held until the Stop is stored");

  const isAgain = again?.history === history && again.fence === fence;

  if (!isFree && !isAgain && !(isForStop && !isKept)) {
    const isKnown = has("a server that hears of its own claim asks again with its fence");
    const next = row.owner === by && !isKnown ? breaking(state, promises.itself) : state;

    const living = row.owner === null ? null : { by: row.owner, history, fence };

    return { state: next, answer: { tag: "held", living } };
  }

  const isTaken = !isFree && row.isForStop && row.owner !== by;
  const isLate = state.givenBack === id;

  const checked = isTaken
    ? breaking(state, promises.stop)
    : isLate
      ? breaking(state, promises.free)
      : state;

  const next = {
    history,
    fence: has("each claim raises the fence") ? fence + 1 : fence,
  };

  return {
    state: {
      ...checked,
      givenBack: null,
      row: { ...row, ...next, owner: by, left: life, isForStop, claim: id, isClaimNewest: true },
    },
    answer: { tag: "claimed", ...next },
  };
};

const extend = (
  { has }: Rules,
  state: State,
  { by, history, fence }: Extract<Call, { kind: "extend" | "giveBack" }>,
): Done => {
  const { row, otherLeft } = state;
  const kept = { ...state, otherLeft: otherLeft === null ? null : life };

  if (row.lock) {
    return { state: kept, answer: { tag: "busy" } };
  }

  const isNewest = row.history === history && row.fence === fence;

  if (!isNewest && has("extending looks at the fence")) {
    return { state: kept, answer: { tag: "lost" } };
  }

  const isFree = isNewest && row.owner === null;
  const checked = isFree ? breaking(kept, promises.free) : kept;
  const owner = isFree ? by : row.owner;

  return {
    state: { ...checked, row: { ...row, owner, left: owner === null ? 0 : life } },
    answer: { tag: "extended" },
  };
};

const giveBack = (
  { has }: Rules,
  state: State,
  { by, history, fence }: Extract<Call, { kind: "extend" | "giveBack" }>,
): Done => {
  const { row } = state;

  const isRefused =
    (row.history !== history && has("giving back looks at the history")) ||
    (row.fence !== fence && has("giving back looks at the fence"));

  if (isRefused) {
    return { state, answer: { tag: "done" } };
  }

  const isOther = row.owner !== null && row.owner !== by;
  const checked = isOther ? breaking(state, promises.other) : state;

  return {
    state: {
      ...checked,
      givenBack: row.claim,
      row: {
        ...row,
        fence: has("giving back raises the fence") ? row.fence + 1 : row.fence,
        owner: null,
        left: 0,
        isForStop: false,
        claim: has("giving back keeps the id of the claim") ? row.claim : null,
        isClaimNewest: false,
      },
    },
    answer: { tag: "done" },
  };
};

const commit = (
  state: State,
  { by, history, fence, what }: Extract<Call, { kind: "commit" }>,
): Done => {
  const { row, stops } = state;
  const batch = `${by}.${history}.${fence}`;

  if (row.history !== history || row.fence !== fence) {
    return { state, answer: { tag: "fenced" } };
  }

  if (what === "edit" && row.stored !== null && row.stored !== batch) {
    return { state, answer: { tag: "conflict" } };
  }

  const checked = row.owner === null ? breaking(state, promises.free) : state;

  return {
    state: {
      ...checked,
      stops: what === "Stop" ? stops.filter((name) => name !== nameOf(by)) : stops,
      row: {
        ...row,
        left: life,
        isForStop: false,
        stored: what === "edit" ? batch : row.stored,
      },
    },
    answer: { tag: "stored" },
  };
};
