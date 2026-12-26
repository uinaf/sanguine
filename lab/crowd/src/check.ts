import { type Owned, planOf } from "./edits.ts";
import { type Made, type Plan, wantedOf } from "./load.ts";
import { type Waited, waitsOf } from "./waits.ts";
import type { CrowdSeen, TimedSeen, TimedWork } from "./told.ts";

export type Seen = {
  readonly plan: Plan;
  /** When everybody began, in milliseconds since 1970. */
  readonly from: number;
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

/** One person or agent: what they had to do, did, and got saved. */
export type Author = {
  readonly name: string;
  readonly planned: number;
  readonly made: number;
  readonly saved: number;
  /** Of the last part of the work. */
  readonly savedLate: number;
  readonly open: number;
  /** One for each planned edit. */
  readonly waits: ReadonlyArray<Waited>;
};

/** 99 of 100 edits of a person are saved within this. */
export const goalMs = 250;

const limits = { late99Ms: 10, latestMs: 100, leastTimed: 1000, longRunSeconds: 600 };
const minuteMs = 60_000;

/** The value that this part of all does not exceed. */
export const share = (all: ReadonlyArray<number>, part: number): number =>
  all.toSorted((a, b) => a - b)[Math.max(0, Math.ceil(all.length * part) - 1)] ?? Number.NaN;

const undecided: ReadonlySet<string> = new Set(["open", "undecided", "cannotTell", "forgotten"]);

const isOpen = ({ end }: Made): boolean => undecided.has(end);

const say = (list: ReadonlyArray<unknown>, what: string): Array<string> =>
  list.length === 0 ? [] : [`${list.length} ${what}: ${list.slice(0, 5).join(", ")}`];

const marksOf = (list: ReadonlyArray<Made>) => list.map(({ mark }) => mark);

const allOf = ({ timed, others }: Seen): ReadonlyArray<Made> => [...timed.made, ...others];

function compare(seen: Seen) {
  const { crowd, end } = seen;
  const made = allOf(seen);
  const places = Map.groupBy(end.stored, ({ mark }) => mark);
  const known = new Set(marksOf(made));
  const saved = made.filter((each) => each.end === "saved");
  const refused = made.filter((each) => each.end !== "saved" && !isOpen(each));
  const pictures = [...crowd.pictures, ...end.pictures, end.freshPicture];
  const strange = pictures.filter((picture) => picture !== end.picture);
  const planned = planOf(seen.plan);

  const isOther = ({ mark, cards }: Made): boolean => {
    const [place] = places.get(mark) ?? [];

    return (
      place !== undefined &&
      (place.cards !== cards || (cards === planned.get(mark)?.cards.length && !place.isAsPlanned))
    );
  };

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
      ...say(marksOf(saved.filter(isOther)), "edits are in the log with other content"),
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
      ...say(marksOf(made.filter(isOpen)), "edits have no answer that says how they ended"),
      ...say(
        [...places.keys()].filter((mark) => !known.has(mark)),
        "edits are in the log, and nobody said that they made them",
      ),
      ...(crowd.behind > 0 ? [`${crowd.behind} readers did not get to the end`] : []),
    ],
  };
}

const isPerson = ({ who }: Made): boolean => who !== "agent";

const nameOf = ({ kind, author }: Owned): string =>
  kind === "agent" ? `agent ${author}` : `person ${author}`;

/** Only what somebody made while everybody had to work counts. */
export const inTime = ({ from, plan }: Seen, { at }: Made): boolean =>
  at >= from && at <= from + plan.seconds * 1000;

const lastPartMs = ({ seconds }: Plan): number => Math.min(minuteMs, (seconds * 1000) / 2);

export function authorsOf(seen: Seen): ReadonlyArray<Author> {
  const planned = planOf(seen.plan);

  const waits = Map.groupBy(waitsOf(seen.plan, seen.from, allOf(seen)), (each) =>
    nameOf(each.planned),
  );

  const till = seen.from + seen.plan.seconds * 1000;

  const mine = Map.groupBy(
    allOf(seen).filter((each) => inTime(seen, each)),
    ({ mark }) => {
      const owned = planned.get(mark);

      return owned === undefined ? "nobody" : nameOf(owned);
    },
  );

  return [...Map.groupBy(planned.values(), nameOf)].map(([name, wanted]) => {
    const made = mine.get(name) ?? [];
    const saved = made.filter(({ end }) => end === "saved");

    return {
      ...{ name, planned: wanted.length, made: made.length, saved: saved.length },
      savedLate: saved.filter(({ at }) => at > till - lastPartMs(seen.plan)).length,
      ...{ open: made.filter(isOpen).length, waits: waits.get(name) ?? [] },
    };
  });
}

function askTheActors(seen: Seen): Array<string> {
  const planned = planOf(seen.plan);
  const made = allOf(seen);

  return [
    ...say(
      authorsOf(seen).flatMap(({ name, savedLate }) => (savedLate === 0 ? [name] : [])),
      "of them saved nothing in the last part of the work",
    ),
    ...say(
      marksOf(made.filter(({ mark, cards }) => planned.get(mark)?.cards.length !== cards)),
      "edits had another number of cards than the plan",
    ),
    ...say(
      marksOf(made.filter(({ end }) => end === "too_many_unsaved")),
      "edits were not taken, because too many of that agent were open",
    ),
    ...say(
      made.flatMap((each) =>
        isPerson(each) && each.end !== "saved" && !isOpen(each) ? [`${each.mark} ${each.end}`] : [],
      ),
      "edits of people were refused",
    ),
  ];
}

function askTheRate(seen: Seen): Array<string> {
  const { plan } = seen;
  const made = allOf(seen).filter((each) => inTime(seen, each));
  const wanted = wantedOf(plan);

  const shortfall = (who: string, isOne: (each: Made) => boolean, all: number): Array<string> => {
    const mine = made.filter(isOne);
    const saved = mine.filter(({ end }) => end === "saved").length;

    return saved < all
      ? [`the ${who} made ${mine.length} and saved ${saved} of the ${all} edits of the plan`]
      : [];
  };

  return [
    ...shortfall("people", isPerson, wanted.people),
    ...shortfall("agents", ({ who }) => who === "agent", wanted.agents),
  ];
}

function askTheClock({ plan, timed }: Seen): Array<string> {
  const { most99, longest } = timed.late;

  return [
    ...(most99 > limits.late99Ms || longest > limits.latestMs
      ? [
          `the process that takes the times was late itself: 99% within ${most99.toFixed(0)} ms, at worst ${longest.toFixed(0)}`,
        ]
      : []),
    ...(plan.seconds >= limits.longRunSeconds && timed.made.length < limits.leastTimed
      ? [`only ${timed.made.length} edits were timed`]
      : []),
  ];
}

/** Of the people whose edits are timed. A planned edit that was never made is one of them. */
export const timedWaits = ({ plan, from, timed }: Seen): ReadonlyArray<Waited> =>
  waitsOf(plan, from, timed.made).filter(
    ({ planned: { kind, author } }) => kind === "person" && author < plan.timed,
  );

export function judge(seen: Seen): Verdict {
  const { broken, unsure } = compare(seen);
  const { plan } = seen;
  const mine = timedWaits(seen);
  const fast = mine.filter(({ whole }) => whole <= goalMs).length;

  return {
    broken,
    unsure: [
      ...unsure,
      ...askTheActors(seen),
      ...(plan.isTiny ? [] : [...askTheRate(seen), ...askTheClock(seen)]),
    ],
    isSlow: !plan.isTiny && fast * 100 < mine.length * 99,
  };
}
