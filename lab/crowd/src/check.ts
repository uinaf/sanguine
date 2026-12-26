import { graceMs, type Owned, planOf } from "./edits.ts";
import type { Made, Plan, Who } from "./load.ts";
import { type Waited, waitsOf } from "./waits.ts";
import type { Samples, Settled, TimedSeen, TimedWork } from "./told.ts";

export type Seen = {
  readonly plan: Plan;
  /** When everybody began, in milliseconds since 1970. */
  readonly from: number;
  readonly timed: TimedWork;
  /** Of everybody whose edits are not timed. */
  readonly others: ReadonlyArray<Made>;
  /** Where the server said that it saved the last edit before the kill. */
  readonly head: number;
  /** Before the kill: the timed people with the reader of the log, and the crowd. */
  readonly settled: ReadonlyArray<Settled>;
  readonly samples: ReadonlyArray<Samples>;
  readonly end: TimedSeen;
};

export type Verdict = {
  /** A promise that was broken. */
  readonly broken: ReadonlyArray<string>;
  /** Why this run proves nothing. */
  readonly unsure: ReadonlyArray<string>;
  /** The groups in which fewer than 99 of 100 planned edits were saved in time. */
  readonly slow: ReadonlyArray<string>;
};

/** One person or agent: what they had to do, did, and got saved. */
export type Author = {
  readonly name: string;
  readonly planned: number;
  readonly made: number;
  /** While everybody had to work. */
  readonly saved: number;
  /** Of these, in the last part of the work. */
  readonly savedLate: number;
  /** Made in time, and saved only after the work was over. */
  readonly savedAfter: number;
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

/** Every edit, with the moment when the server answered, also where an app heard of it later. */
export const answersOf = ({ timed, others }: Seen): ReadonlyArray<Made> => [
  ...timed.made.map((each) =>
    each.answeredMs === null
      ? { ...each, ms: null, end: "open" }
      : { ...each, ms: each.answeredMs, end: each.end },
  ),
  ...others,
];

const isOpen = ({ end }: Made): boolean => undecided.has(end);

const say = (list: ReadonlyArray<unknown>, what: string): Array<string> =>
  list.length === 0 ? [] : [`${list.length} ${what}: ${list.slice(0, 5).join(", ")}`];

const marksOf = (list: ReadonlyArray<Made>) => list.map(({ mark }) => mark);

const allOf = (seen: Seen): ReadonlyArray<Made> => answersOf(seen);

function compare(seen: Seen) {
  const { settled, head, end } = seen;
  const made = allOf(seen);
  const places = Map.groupBy(end.stored, ({ mark }) => mark);
  const known = new Set(marksOf(made));
  const saved = made.filter((each) => each.end === "saved");
  const refused = made.filter((each) => each.end !== "saved" && !isOpen(each));
  const pages = [...settled.flatMap((each) => each.pages), ...end.pages];
  const [sure, open] = [true, false].map((is) => pages.filter(({ isSaved }) => isSaved === is));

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
      ...(end.heard > end.kept
        ? [`the restarted log has ${end.kept} entries, and the witness heard ${end.heard}`]
        : []),
      ...say(
        (sure ?? [])
          .filter(({ applied, picture }) => end.pictures[applied] !== picture)
          .map(({ name, applied }) => `${name} at entry ${applied}`),
        "pages show another canvas than the log gives",
      ),
      ...(end.last === head
        ? []
        : [`the last edit is entry ${end.last} of the log, and the server said ${head}`]),
    ],
    unsure: [
      ...say(marksOf(made.filter(isOpen)), "edits have no answer that says how they ended"),
      ...say(
        [...places.keys()].filter((mark) => !known.has(mark)),
        "edits are in the log, and nobody said that they made them",
      ),
      ...say(
        settled.flatMap(({ gone }) => gone.map(({ name }) => name)),
        "of them were not there all the time, so the server had less to do",
      ),
      ...(settled.some(({ unobserved }) => unobserved)
        ? [`the crowd could not confirm entry ${head} by the deadline`]
        : []),
      ...say(
        settled.flatMap(({ late }) => late),
        `of them did not have entry ${head} in time, the last edit before the kill`,
      ),
      ...say(
        pages.flatMap(({ name, applied, received }) =>
          applied > received ? [`${name}: applied ${applied}, received ${received}`] : [],
        ),
        "pages applied more than they had received, so nobody can say what they show",
      ),
      ...say(
        pages.flatMap(({ name, applied, received }) =>
          received > applied ? [`${name}: applied ${applied}, received ${received}`] : [],
        ),
        "pages had received entries they had not applied, so nobody can say what they show",
      ),
      ...(end.heard < end.kept
        ? [`the witness heard ${end.heard} entries, and the restarted log has ${end.kept}`]
        : []),
      ...(end.kept === head
        ? []
        : [
            `the restarted log has ${end.kept} entries, and the last edit before the kill is entry ${head}`,
          ]),
      ...say(
        (sure ?? []).flatMap(({ name, applied, received }) =>
          applied < head ? [`${name}: applied ${applied}, received ${received}`] : [],
        ),
        `pages show an older entry than ${head}, the last edit before the kill`,
      ),
      ...say(
        (open ?? []).map(
          ({ name, applied, received }) => `${name}: applied ${applied}, received ${received}`,
        ),
        "pages still had an open edit, so nobody can compare them",
      ),
      ...say(
        end.stored.flatMap(({ mark, position }) => (position > head ? [mark] : [])),
        "edits were saved after the last one",
      ),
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

const answeredAt = ({ at, ms }: Made): number => at + (ms ?? Number.POSITIVE_INFINITY);

/** Counts only the edits of the plan, each once. So nothing else can stand for one that is missing. */
export function authorsOf(seen: Seen): ReadonlyArray<Author> {
  const { plan, from } = seen;
  const till = from + plan.seconds * 1000;
  const all = waitsOf(plan, from, allOf(seen));

  return [...Map.groupBy(all, ({ planned }) => nameOf(planned))].map(([name, waits]) => {
    const made = waits.flatMap((each) =>
      each.made !== undefined && inTime(seen, each.made) ? [each.made] : [],
    );

    const saved = made.filter(({ end }) => end === "saved");
    const during = saved.filter((each) => answeredAt(each) <= till);

    return {
      ...{ name, waits, planned: waits.length, made: made.length, saved: during.length },
      savedLate: saved.filter(
        (each) => answeredAt(each) > till - lastPartMs(plan) && answeredAt(each) <= till + graceMs,
      ).length,
      savedAfter: saved.length - during.length,
      open: made.filter(isOpen).length,
    };
  });
}

const whoMakes = ({ kind, author }: Owned, { timed }: Plan): Who =>
  kind === "agent" ? "agent" : author < timed ? "timed" : "person";

function askTheActors(seen: Seen): Array<string> {
  const planned = planOf(seen.plan);
  const made = allOf(seen);

  const tailFrom = seen.plan.seconds * 1000 - lastPartMs(seen.plan);

  return [
    ...say(
      authorsOf(seen).flatMap(({ name, savedLate, waits }) =>
        savedLate === 0 && waits.some(({ planned }) => planned.at >= tailFrom) ? [name] : [],
      ),
      "of them saved nothing in the last part of the work",
    ),
    ...say(
      [...Map.groupBy(made, ({ mark }) => mark)].flatMap(([mark, rows]) =>
        rows.length > 1 ? [mark] : [],
      ),
      "edits were told more than once",
    ),
    ...say(
      marksOf(
        made.filter(({ mark, who }) => {
          const mine = planned.get(mark);

          return mine === undefined || whoMakes(mine, seen.plan) !== who;
        }),
      ),
      "edits are not in the plan of whoever made them",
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
  return Map.groupBy(authorsOf(seen), ({ name }) =>
    name.startsWith("agent") ? "agents" : "people",
  )
    .entries()
    .flatMap(([who, all]) => {
      const sum = (of: (each: Author) => number) =>
        all.reduce((total, each) => total + of(each), 0);

      const [planned, made] = [sum((each) => each.planned), sum((each) => each.made)];
      const saved = sum((each) => each.saved + each.savedAfter);

      return saved < planned
        ? [`the ${who} made ${made} and saved ${saved} of the ${planned} edits of the plan`]
        : [];
    })
    .toArray();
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

export type Group = {
  readonly name: string;
  readonly waits: ReadonlyArray<Waited>;
  /** How many were saved within `goalMs`. */
  readonly fast: number;
};

/**
 * The planned edits of all, of the people, of the agents and of the timed people. An edit that was never
 * made is one of them. Only the timed people run the shipped client in a process of their own.
 */
export function groupsOf(seen: Seen): ReadonlyArray<Group> {
  const { plan, from } = seen;
  const all = waitsOf(plan, from, allOf(seen));

  const group = (name: string, isIn: (planned: Owned) => boolean): Group => {
    const waits = all.filter(({ planned }) => isIn(planned));

    return { name, waits, fast: waits.filter(({ whole }) => whole <= goalMs).length };
  };

  return [
    group("everybody", () => true),
    group("people", ({ kind }) => kind === "person"),
    group("agents", ({ kind }) => kind === "agent"),
    group("timed people", (planned) => whoMakes(planned, plan) === "timed"),
  ];
}

export function judge(seen: Seen): Verdict {
  const { broken, unsure } = compare(seen);
  const { plan } = seen;

  return {
    broken,
    unsure: [
      ...unsure,
      ...askTheActors(seen),
      ...askTheRate(seen),
      ...(plan.isTiny ? [] : askTheClock(seen)),
    ],
    slow: plan.isTiny
      ? []
      : groupsOf(seen).flatMap(({ name, waits, fast }) =>
          fast * 100 < waits.length * 99 ? [name] : [],
        ),
  };
}
