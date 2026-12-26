import { expect, test } from "vite-plus/test";

import { judge, type Seen } from "../src/check.ts";
import { goal, type Made, tiny, wantedOf } from "../src/load.ts";
import type { TimedMade } from "../src/told.ts";

const made = (mark: number, more: Partial<Made> = {}): Made => ({
  ...{ mark, cards: 1, who: "person", at: 0, end: "saved", ms: 20 },
  ...more,
});

const timedMade = (mark: number, more: Partial<TimedMade> = {}): TimedMade => ({
  ...{ mark, cards: 1, who: "timed", at: 0, end: "saved", ms: 20 },
  ...{ hasAgent: false, before: 1, way: 18, after: 1 },
  ...more,
});

const deaf = { half: 1, most99: 2, longest: 3 };

const good: Seen = {
  plan: tiny,
  timed: { made: [timedMade(1), timedMade(2)], late: { most99: 1, longest: 5 }, deaf },
  others: [made(3), made(4, { who: "agent", cards: 30 }), made(5, { end: "changed" })],
  crowd: { pictures: ["same"], behind: 0, closes: 0, waits: 0, again: 0 },
  end: {
    ...{ pictures: ["same", "same"], picture: "same", freshPicture: "same" },
    ...{ changedAt: 0, heard: 5, kept: 5 },
    stored: [
      { mark: 1, position: 2, cards: 1 },
      { mark: 2, position: 3, cards: 1 },
      { mark: 3, position: 4, cards: 1 },
      { mark: 4, position: 5, cards: 30 },
    ],
  },
};

const without = (mark: number) => good.end.stored.filter((each) => each.mark !== mark);

test("a run in which everything is right is good", () => {
  expect(judge(good)).toEqual({ broken: [], unsure: [], isSlow: false });
});

test.for<[string, Seen, string]>([
  [
    "an edit that is not in the log",
    { ...good, end: { ...good.end, stored: without(3) } },
    "1 edits are lost: a page heard that they are saved, and the log does not have them: 3",
  ],
  [
    "an edit that is there twice",
    {
      ...good,
      end: { ...good.end, stored: [...good.end.stored, { mark: 2, position: 6, cards: 1 }] },
    },
    "1 edits are in the log twice: 2",
  ],
  [
    "an edit that lost some of its cards",
    {
      ...good,
      end: { ...good.end, stored: [...without(4), { mark: 4, position: 5, cards: 29 }] },
    },
    "1 edits are in the log with other content: 4",
  ],
  [
    "a refused edit that is saved",
    {
      ...good,
      end: { ...good.end, stored: [...good.end.stored, { mark: 5, position: 6, cards: 1 }] },
    },
    "1 edits are in the log, and their page heard that they are not: 5",
  ],
  [
    "an entry that a reader got in another form",
    { ...good, end: { ...good.end, changedAt: 4 } },
    "entry 4 is gone or changed since the readers got it",
  ],
  [
    "a page with another canvas",
    { ...good, crowd: { ...good.crowd, pictures: ["other"] } },
    "1 pages show another canvas than the log gives: other",
  ],
])("finds %s", ([, seen, said]) => {
  expect(judge(seen)).toMatchObject({ broken: [said], unsure: [] });
});

const { people, agents } = wantedOf(goal);

const full: Seen = {
  ...good,
  plan: goal,
  timed: {
    made: Array.from({ length: people / 10 }, (_, at) => timedMade(at)),
    late: { most99: 1, longest: 5 },
    deaf,
  },
  others: [
    ...Array.from({ length: people * 0.9 }, (_, at) => made(people + at)),
    ...Array.from({ length: agents }, (_, at) => made(2 * people + at, { who: "agent" })),
  ],
};

const whole: Seen = {
  ...full,
  end: {
    ...full.end,
    stored: [...full.timed.made, ...full.others].map(({ mark, cards }, at) => ({
      ...{ mark, cards, position: at + 1 },
    })),
  },
};

const timedWith = (more: Partial<TimedMade>, count: number) =>
  whole.timed.made.map((each, at) => (at < count ? { ...each, ...more } : each));

test("a full run is good when 99 of 100 edits are fast", () => {
  const slow = Math.floor(whole.timed.made.length / 100) - 1;
  const timed = { ...whole.timed, made: timedWith({ ms: 900 }, slow) };

  expect(judge({ ...whole, timed })).toEqual({ broken: [], unsure: [], isSlow: false });
});

test("a full run is too slow when 2 of 100 edits are", () => {
  const slow = Math.ceil(whole.timed.made.length / 50);
  const timed = { ...whole.timed, made: timedWith({ ms: 251 }, slow) };

  expect(judge({ ...whole, timed })).toEqual({ broken: [], unsure: [], isSlow: true });
});

test.for<[string, Seen, RegExp]>([
  [
    "the process that takes the times was late",
    { ...whole, timed: { ...whole.timed, late: { most99: 1, longest: 200 } } },
    /^the process that takes the times was late itself/u,
  ],
  [
    "the crowd made only half of its edits",
    { ...whole, others: whole.others.filter(({ who }, at) => who === "agent" || at % 2 === 0) },
    /^the people made \d+ edits and not \d+$/u,
  ],
  [
    "an edit never had an answer",
    { ...good, others: [...good.others, made(9, { end: "open", ms: null })] },
    /^1 edits never had an answer: 9$/u,
  ],
  [
    "a reader did not get to the end",
    { ...good, crowd: { ...good.crowd, behind: 2, pictures: ["other"] } },
    /^2 readers did not get to the end$/u,
  ],
  [
    "a whole group could not save",
    {
      ...good,
      others: [made(3), made(4, { who: "agent", end: "changed" })],
      end: { ...good.end, stored: without(4) },
    },
    /^only 0 of 1 edits were saved in the group "agent"$/u,
  ],
])("measures nothing when %s", ([, seen, said]) => {
  const { broken, unsure } = judge(seen);

  expect(broken).toEqual([]);
  expect(unsure).toContainEqual(expect.stringMatching(said));
});
