import { caseOf } from "../case.ts";
import type { Case, SavedStories } from "../case.ts";
import { Register } from "../register.ts";
import type { Model } from "../search.ts";
import { apply, blocked, canDecide, callGuards, initial } from "./calls.ts";
import type { CallGuard, Calls, Event, Request } from "./calls.ts";

const a: Request = { canvas: "one", person: "Ben", history: 1, id: "A", kind: "remove" };
const b: Request = { ...a, id: "B" };
const fewer: Request = { ...a, kind: "reduce" };
const less: Request = { ...fewer, id: "B" };

const events = {
  "remove A": { type: "begin", name: "first", call: a },
  "remove B": { type: "begin", name: "second", call: b },
  "retry A": { type: "begin", name: "retry", call: a },
  "reduce A": { type: "begin", name: "first", call: fewer },
  "remove A read-only": { type: "begin", name: "first", call: a, readOnly: true },
  "reduce B read-only": { type: "begin", name: "second", call: less, readOnly: true },
  "first sees 5": { type: "answer", name: "first", read: 5 },
  "second sees 6": { type: "answer", name: "second", read: 6 },
  "retry sees 6": { type: "answer", name: "retry", read: 6 },
  "first fails": { type: "answer", name: "first", read: "failed" },
  "second fails": { type: "answer", name: "second", read: "failed" },
  unreadable: { type: "answer", name: "first", read: "unreadable" },
  "A at 5": { type: "stored", entry: a, position: 5 },
  "A at 6": { type: "stored", entry: a, position: 6 },
  "B at 5": { type: "stored", entry: b, position: 5 },
  "B at 6": { type: "stored", entry: b, position: 6 },
  "C at 6": { type: "stored", entry: { ...a, id: "C" }, position: 6 },
  "C at 9": { type: "stored", entry: { ...a, id: "C" }, position: 9 },
  "reduce A at 6": { type: "stored", entry: fewer, position: 6 },
  "reduce B at 6": { type: "stored", entry: less, position: 6 },
  "A on another canvas": { type: "stored", entry: { ...a, canvas: "two" }, position: 5 },
  "A for Ann": { type: "stored", entry: { ...a, person: "Ann" }, position: 5 },
  "A in the new history": { type: "stored", entry: { ...a, history: 2 }, position: 5 },
  "C in the new history": { type: "stored", entry: { ...a, id: "C", history: 2 }, position: 9 },
  "one second": { type: "advance", seconds: 1 },
  "four seconds": { type: "advance", seconds: 4 },
  "five seconds": { type: "advance", seconds: 5 },
  "another 3659 seconds": { type: "advance", seconds: 3659 },
  restore: { type: "restore" },
  reopen: { type: "reopen" },
  takeover: { type: "takeover" },
  "older server quiet": { type: "quiet" },
  "batch sent": { type: "submit" },
  "batch answered": { type: "acknowledge" },
} as const satisfies Record<string, Event>;

type Action = keyof typeof events;

type Check = (
  state: Calls & {
    readonly ben: boolean;
    readonly agent: boolean;
    readonly ann: boolean;
    readonly decides: boolean;
  },
) => boolean;

const out: Check = (state) => state.holds.length > 0;
const cleared: Check = (state) => !out(state);
const first = (state: Calls) => state.attempts[0]?.stage;
const noPosition: Check = (state) => state.holds[0]?.bound === null && first(state) === "not_yet";
const onlyB: Check = (state) => state.holds.length === 1 && state.holds[0]?.id === "B";
const noted = ["remove A", "first sees 5"] as const;

const retried = [
  "remove A",
  "first fails",
  "takeover",
  "retry A",
  "retry sees 6",
  "A at 5",
] as const;

type Example = readonly [ReadonlyArray<Action>, Check];

const examples: Record<CallGuard, Example> = {
  "a failed read supplies no bound": [["remove A", "first fails"], noPosition],
  "an unreadable entry supplies no bound": [["remove A", "unreadable"], noPosition],
  "the question ends after five seconds": [["remove A", "five seconds"], noPosition],
  "an expired attempt cannot answer": [["remove A", "five seconds", "first sees 5"], noPosition],
  "an independent request keeps its own record": [["remove A", "remove B", "A at 5"], onlyB],
  "a retry keeps the first proven bound": [
    [...noted, "retry A", "retry sees 6", "B at 6"],
    cleared,
  ],
  "a retry renews the time outside": [
    ["remove A", "one second", "retry A", "another 3659 seconds"],
    out,
  ],
  "an exact request needs no bound": [["remove A", "first fails", "A at 5"], cleared],
  "another id needs a bound": [["remove A", "first fails", "C at 9"], out],
  "another id needs a strictly later entry": [[...noted, "B at 5"], out],
  "the same id needs the same kind": [[...noted, "reduce A at 6"], out],
  "fewer permissions cannot prove removal": [[...noted, "reduce B at 6"], out],
  "a later removal proves fewer permissions": [["reduce A", "first sees 5", "B at 6"], cleared],
  "the canvas must match": [["remove A", "A on another canvas"], out],
  "the person must match": [["remove A", "A for Ann"], out],
  "a restore separates histories": [[...noted, "restore", "A in the new history"], out],
  "a read-only permissions call adds no shut-out": [
    ["reduce B read-only", "second sees 6"],
    (state) => cleared(state) && first(state) === "not_yet",
  ],
  "read-only removal has a distinct answer": [
    ["remove A read-only", "first sees 5"],
    (state) => out(state) && first(state) === "out here",
  ],
  "the retry waits for the older server": [
    retried,
    (state) => state.attempts[1]?.stage === "waiting",
  ],
  "an unanswered batch costs the room its claim": [
    ["batch sent", ...noted, "five seconds"],
    (state) => !state.owns && first(state) === "not_yet",
  ],
  "a submitted batch comes before revocation": [
    ["batch sent", ...noted],
    (state) => !state.decides,
  ],
  "the door closes before the first read": [["remove A"], (state) => state.ben && !state.ann],
  "agents share their person's shut-out": [
    ["remove A read-only"],
    (state) => state.agent && !state.ann,
  ],
  "a prior history cannot answer after restore": [
    ["remove A", "restore", "first sees 5"],
    noPosition,
  ],
  "a room reopening preserves an unanswered batch": [
    ["batch sent", ...noted, "reopen", "five seconds"],
    (state) => !state.owns,
  ],
};

interface Schedule {
  readonly tracks: ReadonlyArray<ReadonlyArray<Action>>;
  readonly check: Check;
}

interface State {
  readonly calls: Calls;
  readonly remaining: Schedule["tracks"];
}

const modelOf = ({ tracks, check }: Schedule, promise: string, omit?: CallGuard): Model<State> => {
  const done = ({ remaining }: State) => remaining.every((track) => track.length === 0);

  return {
    start: { calls: initial, remaining: tracks },
    steps: ({ calls, remaining }) =>
      remaining.flatMap(([name, ...tail], index) =>
        name
          ? [
              {
                name,
                next: {
                  calls: apply(calls, events[name], omit),
                  remaining: remaining.with(index, tail),
                },
              },
            ]
          : [],
      ),
    broken: (state) => {
      if (!done(state)) {
        return [];
      }

      const { calls } = state;

      const observed = {
        ...calls,
        ben: blocked(calls, a, omit),
        agent: blocked(calls, { ...a, agent: "bot" }, omit),
        ann: blocked(calls, { canvas: "one", person: "Ann" }, omit),
        decides: canDecide(calls, omit),
      };

      return check(observed) ? [] : [promise];
    },
    isDone: done,
    openBook: () => {
      const states = new Register<State>();

      return {
        write: (state) => String(states.numberOf(state)),
        read: (key) => states.valueOf(Number(key)),
      };
    },
  };
};

export const callStories: SavedStories = Object.fromEntries(
  callGuards.map((guard) => [guard, { promise: guard, story: examples[guard][0] }]),
);

const controls = callGuards.map((guard) => {
  const [story, check] = examples[guard];
  const schedule = { tracks: [story], check };

  return caseOf({
    name: guard,
    model: modelOf(schedule, guard, guard),
    guarded: modelOf(schedule, guard),
    without: [guard],
    expected: { tag: "breaks", promise: guard, story },
  });
});

const holds = (
  name: string,
  tracks: Schedule["tracks"],
  check: Check,
  states: number,
  steps: number,
): Case => {
  const model = modelOf({ tracks, check }, name);

  return caseOf({ name, model, guarded: model, expected: { tag: "holds", states, steps } });
};

export const callCases: ReadonlyArray<Case> = [
  holds(
    "a submitted batch answers before the decision",
    [["batch sent", ...noted, "batch answered"]],
    (state) => state.decides,
    5,
    5,
  ),
  holds(
    "a removal in a read-only room also waits for quiet",
    [["takeover", "remove A read-only", "first sees 5"]],
    (state) => first(state) === "waiting" && state.ben && !state.decides,
    4,
    4,
  ),
  holds(
    "a question is still open at four seconds",
    [["remove A", "four seconds"]],
    (state) => first(state) === "asking" && state.ben,
    3,
    3,
  ),
  holds(
    "a stored request matches at equality",
    [[...noted, "A at 5"]],
    (state) => cleared(state) && first(state) === "revoked",
    4,
    4,
  ),
  holds(
    "an exact reduction settles even without a position",
    [["reduce A", "first fails", "reduce A at 6"]],
    cleared,
    4,
    4,
  ),
  holds(
    "a third removal at six leaves the second bound intact",
    [
      [...noted, "C at 6"],
      ["remove B", "second sees 6"],
    ],
    (state) => onlyB(state) && state.holds[0]?.bound === 6,
    18,
    26,
  ),
  holds(
    "a failed second read keeps its hold",
    [[...noted, "C at 9"], ["remove B", "second fails"], ["reopen"]],
    (state) => onlyB(state) && state.holds[0]?.bound === null,
    36,
    68,
  ),
  holds(
    "read-only reduction never clears a removal",
    [["remove A read-only", "first sees 5"], ["reduce B read-only", "second sees 6"], ["reopen"]],
    (state) =>
      state.holds.length === 1 &&
      state.holds[0]?.id === "A" &&
      state.attempts.find((one) => one.name === "second")?.stage === "not_yet",
    26,
    47,
  ),
  holds(
    "an older server and a submitted batch both finish",
    [
      ["batch sent", "batch answered"],
      ["takeover", "older server quiet"],
      [...noted, "A at 5"],
    ],
    (state) => first(state) === "revoked",
    41,
    84,
  ),
  holds(
    "a reused id in another history cannot end the earlier call",
    [[...noted, "restore", "A in the new history", "C in the new history"], ["reopen"]],
    out,
    12,
    17,
  ),
  holds(
    "the read-only call fails when the entry is unreadable",
    [["remove A read-only", "unreadable", "reopen", "C at 9"]],
    noPosition,
    5,
    5,
  ),
  holds(
    "the caller retries while the first question is still open",
    [["remove A", "one second", "retry A", "four seconds", "first sees 5", "retry sees 6"]],
    (state) =>
      first(state) === "not_yet" && state.holds[0]?.bound === 6 && state.holds[0]?.until === 3661,
    7,
    7,
  ),
  holds(
    "the first result to arrive fixes the retry bound",
    [["remove A", "retry A", "retry sees 6", "first sees 5", "B at 6"]],
    (state) => state.holds[0]?.bound === 6,
    6,
    6,
  ),
  holds(
    "a retry can answer when the older server falls quiet",
    [[...retried, "older server quiet"]],
    (state) => state.attempts[1]?.stage === "revoked" && cleared(state),
    8,
    8,
  ),
  holds(
    "the same removal at the retry position settles both attempts",
    [[...noted, "retry A", "retry sees 6", "A at 6"]],
    (state) => cleared(state) && state.attempts.every((one) => one.stage === "revoked"),
    6,
    6,
  ),
  holds(
    "a failed retry cannot erase the first bound",
    [[...noted, "retry A", "five seconds", "B at 6"]],
    (state) => cleared(state) && state.attempts[1]?.stage === "not_yet",
    6,
    6,
  ),
  holds(
    "a read-only removal without proof keeps the person out after reopening",
    [["remove A read-only", "first fails", "reopen", "C at 9"]],
    (state) => state.ben && state.agent && !state.ann && noPosition(state),
    5,
    5,
  ),
  holds(
    "a read-only reduction leaves old passes alone",
    [["reduce B read-only", "second sees 6", "reopen"]],
    (state) => !state.ben && !state.agent && first(state) === "not_yet" && !state.decides,
    4,
    4,
  ),
  holds(
    "a second attempt still has its own second after the first expires",
    [["remove A", "one second", "retry A", "four seconds"]],
    (state) => first(state) === "not_yet" && state.attempts[1]?.stage === "asking",
    5,
    5,
  ),
  holds(
    "a different id below the bound proves nothing",
    [["remove B", "second sees 6", "A at 5"]],
    (state) => onlyB(state) && state.ben,
    4,
    4,
  ),
  holds(
    "a permissions entry proves a reduction above the bound",
    [["reduce A", "first sees 5", "reduce B at 6"]],
    cleared,
    4,
    4,
  ),
  holds(
    "an equal removal cannot prove another reduction",
    [["reduce A", "first sees 5", "B at 5"]],
    out,
    4,
    4,
  ),
  holds(
    "a reused id cannot upgrade a reduction to a removal",
    [["reduce A", "first sees 5", "A at 5"]],
    out,
    4,
    4,
  ),
  holds(
    "a missing reduction bound requires its own id and kind",
    [["reduce A", "first fails", "C at 9", "A at 5"]],
    out,
    5,
    5,
  ),
  holds(
    "a renewed hold expires after the last old pass",
    [["remove A", "one second", "retry A", "another 3659 seconds", "one second"]],
    cleared,
    6,
    6,
  ),
  holds(
    "a late completion cannot undo the step down",
    [["batch sent", ...noted, "five seconds", "batch answered", "A at 5"]],
    (state) => !state.owns && first(state) === "not_yet",
    7,
    7,
  ),
  holds(
    "a late first answer leaves the failed second request alone",
    [["remove A", "remove B", "second fails", "five seconds", "first sees 5", "C at 9"]],
    (state) => state.holds.length === 2 && state.holds.every((one) => one.bound === null),
    7,
    7,
  ),
  ...controls,
];
