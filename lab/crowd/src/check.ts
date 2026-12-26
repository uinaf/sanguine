import { type Made, type Plan, wantedOf } from "./load.ts";
import type { CrowdSeen, TimedSeen, TimedWork } from "./told.ts";

export type Seen = {
  readonly plan: Plan;
  readonly timed: TimedWork;
  /** Of everybody whose edits are not timed. */
  readonly others: ReadonlyArray<Made>;
  readonly crowd: CrowdSeen;
  readonly end: TimedSeen;
};

export type Verdict = {
  /** A promise that was broken. */
  readonly broken: ReadonlyArray<string>;
  /** Why this run proves nothing. */
  readonly unsure: ReadonlyArray<string>;
  readonly isSlow: boolean;
};

/** 99 of 100 edits of a person are saved within this. */
export const goalMs = 250;

const limits = {
  late99Ms: 10,
  latestMs: 100,
  leastTimed: 1000,
  longRunSeconds: 600,
  share: 0.95,
  saved: 0.5,
};

export const share = (all: ReadonlyArray<number>, part: number): number => {
  const sorted = all.toSorted((a, b) => a - b);

  return sorted[Math.min(sorted.length - 1, Math.floor(sorted.length * part))] ?? Number.NaN;
};

const isOpen = ({ end }: Made): boolean => end === "open" || end === "undecided";

/** An edit without an answer took forever, so it can never make a run look faster. */
export const tookOf = ({ ms }: Made): number => ms ?? Number.POSITIVE_INFINITY;

const say = (list: ReadonlyArray<unknown>, what: string): Array<string> =>
  list.length === 0 ? [] : [`${list.length} ${what}: ${list.slice(0, 5).join(", ")}`];

const marksOf = (list: ReadonlyArray<Made>) => list.map(({ mark }) => mark);

function compare({ timed, others, crowd, end }: Seen) {
  const made = [...timed.made, ...others];
  const places = Map.groupBy(end.stored, ({ mark }) => mark);
  const known = new Set(made.map(({ mark }) => mark));
  const saved = made.filter((each) => each.end === "saved");
  const refused = made.filter((each) => each.end !== "saved" && !isOpen(each));
  const pictures = [...crowd.pictures, ...end.pictures, end.freshPicture];
  const strange = pictures.filter((picture) => picture !== end.picture);

  return {
    broken: [
      ...say(
        marksOf(saved.filter(({ mark }) => !places.has(mark))),
        "edits are lost: a page heard that they are saved, and the log does not have them",
      ),
      ...say(
        [...places].flatMap(([mark, list]) => (list.length > 1 ? [mark] : [])),
        "edits are in the log twice",
      ),
      ...say(
        marksOf(
          saved.filter(
            ({ mark, cards }) => places.has(mark) && places.get(mark)?.[0]?.cards !== cards,
          ),
        ),
        "edits are in the log with other content",
      ),
      ...say(
        marksOf(refused.filter(({ mark }) => places.has(mark))),
        "edits are in the log, and their page heard that they are not",
      ),
      ...(end.changedAt > 0
        ? [`entry ${end.changedAt} is gone or changed since the readers got it`]
        : []),
      ...(crowd.behind === 0 ? say(strange, "pages show another canvas than the log gives") : []),
    ],
    unsure: [
      ...say(marksOf(made.filter(isOpen)), "edits never had an answer"),
      ...say(
        [...places.keys()].filter((mark) => !known.has(mark)),
        "edits are in the log, and nobody said how they ended",
      ),
      ...(crowd.behind > 0 ? [`${crowd.behind} readers did not get to the end`] : []),
    ],
  };
}

function askWhoSaved({ timed, others }: Seen): Array<string> {
  return [...Map.groupBy([...timed.made, ...others], ({ who }) => who)].flatMap(([who, made]) => {
    const saved = made.filter(({ end }) => end === "saved").length;

    return saved < made.length * limits.saved
      ? [`only ${saved} of ${made.length} edits were saved in the group "${who}"`]
      : [];
  });
}

function askTheDriver({ plan, timed, others }: Seen): Array<string> {
  if (plan.isTiny) {
    return [];
  }

  const { most99, longest } = timed.late;
  const wanted = wantedOf(plan);
  const agents = others.filter(({ who }) => who === "agent").length;
  const people = others.length - agents + timed.made.length;

  const tooFew = (who: string, count: number, all: number) =>
    count < all * limits.share ? [`the ${who} made ${count} edits and not ${all}`] : [];

  return [
    ...(most99 > limits.late99Ms || longest > limits.latestMs
      ? [
          `the process that takes the times was late itself: 99% within ${most99.toFixed(0)} ms, at worst ${longest.toFixed(0)}`,
        ]
      : []),
    ...tooFew("people", people, wanted.people),
    ...tooFew("agents", agents, wanted.agents),
    ...(plan.seconds >= limits.longRunSeconds && timed.made.length < limits.leastTimed
      ? [`only ${timed.made.length} edits were timed`]
      : []),
  ];
}

export function judge(seen: Seen): Verdict {
  const { broken, unsure } = compare(seen);

  return {
    broken,
    unsure: [...unsure, ...askWhoSaved(seen), ...askTheDriver(seen)],
    isSlow: !seen.plan.isTiny && share(seen.timed.made.map(tookOf), 0.99) > goalMs,
  };
}
