import { expect, test } from "vite-plus/test";

import { judge, type Seen } from "../src/check.ts";
import { type Owned, planOf } from "../src/edits.ts";
import { describe } from "../src/report.ts";
import { goal, type Made, type Plan, tiny } from "../src/load.ts";
import type { TimedMade } from "../src/told.ts";
import { withWireOf } from "../src/wire.ts";

const from = 1_000_000;

const madeOf = ({ mark, cards, at }: Owned, who: Made["who"]): Made => ({
  ...{ mark, cards: cards.length, who, at: from + at, end: "saved", ms: 20, sentMs: 1 },
});

function perfect(plan: Plan): Seen {
  const all = [...planOf(plan).values()];
  const head = all.length;

  const pictures = Array.from({ length: head + 2 }, (_, at) =>
    at === 0 ? "start" : at === head ? "same" : at === head + 1 ? "later" : `entry ${at}`,
  );

  const savedAt = Array.from({ length: head + 2 }, (_, at) => from + at * 10);
  const shown = { name: "viewer 0", applied: head, received: head, isSaved: true, picture: "same" };

  const settled = {
    unobserved: false,
    ...{ tookMs: 5, backs: [], late: [], gone: [], again: 0, waits: 0 },
    pages: [shown],
  };

  const isTimed = ({ kind, author }: Owned) => kind === "person" && author < plan.timed;

  return {
    ...{ plan, from },
    timed: {
      made: all.flatMap((each) =>
        isTimed(each) ? [{ ...madeOf(each, "timed"), hasAgent: false, answeredMs: 18 }] : [],
      ),
      samples: { at: [], who: [] },
      ...{ late: { most99: 1, longest: 5 }, deaf: { half: 1, most99: 2, longest: 3 } },
    },
    others: all.flatMap((each) => (isTimed(each) ? [] : [madeOf(each, each.kind)])),
    ...{ head, samples: [], settled: [{ ...settled, pages: [] }, settled] },
    end: {
      ...{ pages: [shown, { ...shown, name: "person 0" }], last: head },
      ...{ pictures, savedAt },
      ...{ changedAt: 0, heard: all.length, kept: all.length },
      stored: all.map(({ mark, cards }, at) => ({
        ...{ mark, cards: cards.length, position: at + 1, isAsPlanned: true },
      })),
    },
  };
}

const small = perfect(tiny);
const full = perfect(goal);

const settledWith = (seen: Seen, more: Partial<Seen["settled"][number]>): Seen => ({
  ...seen,
  settled: seen.settled.map((each, at) => (at === 1 ? { ...each, ...more } : each)),
});

const withPage = (more: Partial<Seen["end"]["pages"][number]>): Seen =>
  settledWith(small, {
    pages: small.end.pages.slice(0, 1).map((page) => ({ ...page, ...more })),
  });

const withEndPage = (more: Partial<Seen["end"]["pages"][number]>): Seen => ({
  ...small,
  end: {
    ...small.end,
    pages: small.end.pages.map((page, at) => (at === 0 ? { ...page, ...more } : page)),
  },
});

const repeatedTail = (seen: Seen, count: number): Seen => ({
  ...seen,
  end: {
    ...seen.end,
    pictures: seen.end.pictures.map((picture, at) =>
      at > seen.head - count && at <= seen.head ? "same" : picture,
    ),
  },
});

const ofAgent = (author: number, plan: Plan): ReadonlyArray<number> =>
  [...planOf(plan).values()].flatMap((each) =>
    each.kind === "agent" && each.author === author ? [each.mark] : [],
  );

const [first = 0, second = 0] = small.others.flatMap(({ who, mark }) =>
  who === "agent" ? [mark] : [],
);

const storedWithout = (seen: Seen, marks: ReadonlyArray<number>): Seen["end"] => ({
  ...seen.end,
  stored: seen.end.stored.filter(({ mark }) => !marks.includes(mark)),
});

const ended = (seen: Seen, marks: ReadonlyArray<number>, more: Partial<Made>): Seen => ({
  ...seen,
  others: seen.others.map((each) => (marks.includes(each.mark) ? { ...each, ...more } : each)),
  end: storedWithout(seen, marks),
});

const storedAs = (more: Partial<Seen["end"]["stored"][number]>): Seen => ({
  ...small,
  end: {
    ...small.end,
    stored: small.end.stored.map((each) => (each.mark === first ? { ...each, ...more } : each)),
  },
});

test.for<[string, Seen]>([
  ["tiny", small],
  ["full", full],
])("a %s run in which everything is right is good", ([, seen]) => {
  expect(judge(seen)).toEqual({ broken: [], unsure: [], slow: [] });
});

test("an entry followed by a wire refusal is a stored refusal even if the promise said saved", () => {
  const [one, ...rest] = small.timed.made;

  if (!one) {
    throw new Error("expected a timed edit");
  }

  const refusal = withWireOf(one, 0, {
    sent: new Map([[one.mark, 1]]),
    answered: new Map([[one.mark, { at: 30, end: "canvasFull" }]]),
  });

  const seen = { ...small, timed: { ...small.timed, made: [refusal, ...rest] } };

  expect(judge(seen).broken).toEqual([
    `1 edits are in the log, and their page heard that they are not: ${one.mark}`,
  ]);
});

test("a missed observation makes the run incomplete without claiming lag", () => {
  const about = { commit: "0", host: "a host", cores: "", snapshots: "none" };
  const seen = settledWith(small, { unobserved: true, tookMs: 10_001 });
  const judged = judge(seen);

  expect(judged.unsure).toEqual([
    `the crowd could not confirm entry ${small.head} by the deadline`,
  ]);
  const report = describe(seen, about, judged);

  expect(report).toContain("Everybody had the end:   not confirmed by the deadline");
  expect(report).not.toContain("were behind at their last check");
});

test("the report does not say everybody had the end when somebody was late", () => {
  const about = { commit: "0", host: "a host", cores: "", snapshots: "none" };
  const seen = settledWith(full, { late: ["viewer 7: applied 12, received 12"] });
  const said = describe(seen, about, judge(seen));

  expect(said).toContain("no: 1 were behind at their last check");
  expect(said).not.toContain("Everybody had the end:   5");
});

test("the report counts against the whole load of ten minutes", () => {
  const about = { commit: "0", host: "a host", cores: "", snapshots: "none" };
  const said = describe(full, about, judge(full));

  expect(said).toContain("22800 of 22800 edits");
  expect(said).toContain("26400 of 26400 edits: 26400 saved");
  expect(said).toContain("49200 of 49200 saved within 250 ms");
});

test.for<[string, Seen, string]>([
  [
    "an edit that is not in the log",
    { ...small, end: storedWithout(small, [first]) },
    `1 edits are lost: a page heard that they are saved, and the log does not have them: ${first}`,
  ],
  [
    "an edit that is there twice",
    {
      ...small,
      end: { ...small.end, stored: [...small.end.stored, ...small.end.stored.slice(-1)] },
    },
    `1 edits are in the log twice: ${small.end.stored.at(-1)?.mark}`,
  ],
  [
    "an edit that lost some of its cards",
    storedAs({ cards: 1, isAsPlanned: false }),
    `1 edits are in the log with other content: ${first}`,
  ],
  [
    "an edit that moved other cards than the plan says",
    storedAs({ isAsPlanned: false }),
    `1 edits are in the log with other content: ${first}`,
  ],
  [
    "a refused edit that is saved",
    { ...ended(small, [first], { end: "changed" }), end: small.end },
    `1 edits are in the log, and their page heard that they are not: ${first}`,
  ],
  [
    "an entry that a reader got in another form",
    { ...small, end: { ...small.end, changedAt: 4 } },
    "entry 4 is gone or changed since the readers got it",
  ],
  [
    "a page with another canvas",
    withPage({ picture: "other" }),
    `1 pages show another canvas than the log gives: viewer 0 at entry ${small.head}`,
  ],
  [
    "a page with the picture of another entry",
    withPage({ picture: "later" }),
    `1 pages show another canvas than the log gives: viewer 0 at entry ${small.head}`,
  ],
])("finds %s", ([, seen, said]) => {
  expect(judge(seen).broken).toEqual([said]);
});

test("a client that settles late after an answer in time is not slow", () => {
  const late = hundred(2, (each) => [{ ...each, ms: 300 }]);

  expect(judge(late).slow).toEqual([]);
  expect(judge(late).unsure).toEqual([]);
});

test("an edit that the client settled from an entry without an answer has no answer", () => {
  const noAnswer = hundred(1, (each) => [{ ...each, answeredMs: null, ms: 5, end: "saved" }]);

  expect(judge(noAnswer).unsure).toContainEqual(
    expect.stringMatching(/^1 edits have no answer that says how they ended: \d+$/u),
  );
});

test("a tiny run with a missing agent edit proves nothing", () => {
  const [one] = small.others.filter(({ who }) => who === "agent");

  const seen = {
    ...small,
    others: small.others.filter(({ mark }) => mark !== one?.mark),
    end: storedWithout(small, [one?.mark ?? 0]),
  };

  expect(judge(seen).unsure).toContainEqual(
    "the agents made 9 and saved 9 of the 10 edits of the plan",
  );
});

test("a tiny run with a refused agent edit proves nothing", () => {
  const [one] = small.others.filter(({ who }) => who === "agent");
  const seen = ended(small, [one?.mark ?? 0], { end: "changed" });

  expect(judge(seen).unsure).toContainEqual(
    "the agents made 10 and saved 9 of the 10 edits of the plan",
  );
});

test("a page that received one entry more than it applied proves nothing, before and after the kill", () => {
  const page = { applied: small.head, received: small.head + 1 };
  const before = withPage(page);
  const after = withEndPage(page);

  for (const seen of [before, after]) {
    const { broken, unsure } = judge(seen);

    expect(broken).toEqual([]);
    expect(unsure).toContainEqual(
      `1 pages had received entries they had not applied, so nobody can say what they show: viewer 0: applied ${small.head}, received ${small.head + 1}`,
    );
  }
});

test("a wrong picture stays broken when the page also received more than it applied", () => {
  const seen = withPage({ applied: small.head, received: small.head + 1, picture: "other" });
  const { broken, unsure } = judge(seen);

  expect(broken).toEqual([
    `1 pages show another canvas than the log gives: viewer 0 at entry ${small.head}`,
  ]);
  expect(unsure).toContainEqual(
    expect.stringContaining("had received entries they had not applied"),
  );
});

test("a witness that heard fewer entries than the log proves nothing", () => {
  const seen = { ...small, end: { ...small.end, heard: small.head - 1 } };

  expect(judge(seen).unsure).toContainEqual(
    `the witness heard ${small.head - 1} entries, and the restarted log has ${small.head}`,
  );
  expect(judge(seen).broken).toEqual([]);
});

test("a log shorter than what the witness heard is broken", () => {
  const seen = { ...small, end: { ...small.end, heard: small.head + 1 } };

  expect(judge(seen).broken).toContainEqual(
    `the restarted log has ${small.head} entries, and the witness heard ${small.head + 1}`,
  );
});

test("the restarted log must end at the last edit before the kill", () => {
  const seen = { ...small, end: { ...small.end, kept: small.head + 1 } };

  expect(judge(seen).unsure).toContainEqual(
    `the restarted log has ${small.head + 1} entries, and the last edit before the kill is entry ${small.head}`,
  );
});

test("a viewer who left and caught up again makes the run prove nothing", () => {
  expect(judge(settledWith(full, { gone: [{ name: "viewer 9", lost: 1 }] }))).toEqual({
    ...{ broken: [], slow: [] },
    unsure: ["1 of them were not there all the time, so the server had less to do: viewer 9"],
  });
});

test("a page may show an entry that came after the last edit, once it got it", () => {
  const seen = withPage({ picture: "later", applied: small.head + 1, received: small.head + 1 });

  expect(judge(seen)).toMatchObject({ broken: [], unsure: [] });
});

test("a page that shows an older entry rightly proves nothing", () => {
  const applied = small.head - 2;

  expect(
    judge(withPage({ picture: small.end.pictures[applied] ?? "", applied, received: applied })),
  ).toMatchObject({
    broken: [],
    unsure: [
      `1 pages show an older entry than ${small.head}, the last edit before the kill: viewer 0: applied ${applied}, received ${applied}`,
    ],
  });
});

test("receipt ahead of apply with a repeated picture is not taken for the end", () => {
  const seen = withPage({
    applied: small.head - 2,
    received: small.head,
    picture: "same",
  });

  const judged = judge(repeatedTail(seen, 3));

  expect(judged.broken).toEqual([]);
  expect(judged.unsure).toEqual([
    `1 pages had received entries they had not applied, so nobody can say what they show: viewer 0: applied ${small.head - 2}, received ${small.head}`,
    `1 pages show an older entry than ${small.head}, the last edit before the kill: viewer 0: applied ${small.head - 2}, received ${small.head}`,
  ]);
});

test("a page that applied more than it received proves nothing", () => {
  const seen = withPage({
    applied: small.head + 1,
    received: small.head,
    picture: "later",
  });

  expect(judge(seen)).toMatchObject({
    broken: [],
    unsure: [
      `1 pages applied more than they had received, so nobody can say what they show: viewer 0: applied ${small.head + 1}, received ${small.head}`,
    ],
  });
});

test("a page that is late and wrong is found", () => {
  const late = ["viewer 0: applied 7, received 7"];
  const { settled } = withPage({ picture: "other", applied: 7, received: 7 });

  expect(judge(settledWith({ ...small, settled }, { late }))).toMatchObject({
    broken: ["1 pages show another canvas than the log gives: viewer 0 at entry 7"],
    unsure: [
      `1 of them did not have entry ${small.head} in time, the last edit before the kill: viewer 0: applied 7, received 7`,
      `1 pages show an older entry than ${small.head}, the last edit before the kill: viewer 0: applied 7, received 7`,
    ],
  });
});

test("nobody compares a page that still has an open edit", () => {
  const opened = withPage({ picture: "other", isSaved: false });

  expect(judge(opened)).toMatchObject({
    broken: [],
    unsure: [
      `1 pages still had an open edit, so nobody can compare them: viewer 0: applied ${small.head}, received ${small.head}`,
    ],
  });
});

test("the last edit has to be where the server said", () => {
  expect(judge({ ...small, end: { ...small.end, last: 5 } })).toMatchObject({
    broken: [`the last edit is entry 5 of the log, and the server said ${small.head}`],
  });
});

const short = perfect({ ...goal, seconds: 25, perSecond: { people: 40, agents: 44 } });

const hundred = (bad: number, change: (each: TimedMade) => ReadonlyArray<TimedMade>): Seen => ({
  ...short,
  timed: {
    ...short.timed,
    made: short.timed.made.flatMap((each, at) => (at < bad ? change(each) : [each])),
  },
});

const slow = (each: TimedMade) => [{ ...each, answeredMs: 251 }];

test("a short run where everybody saved what was planned is not inconclusive", () => {
  const brief = perfect({ ...goal, seconds: 2, perSecond: { people: 38, agents: 44 } });

  expect(judge(brief)).toEqual({ broken: [], unsure: [], slow: [] });
});

test("the runs about the limit have 100 timed edits", () => {
  expect(short.timed.made).toHaveLength(100);
});

test.for<[string, Seen, boolean]>([
  ["99 of 100 edits are in time", hundred(1, slow), false],
  ["98 of 100 edits are in time", hundred(2, slow), true],
  [
    "2 of 100 are refused at once",
    hundred(2, (each) => [{ ...each, ms: 3, answeredMs: 3, end: "full" }]),
    true,
  ],
  [
    "2 of 100 have no answer",
    hundred(2, (each) => [{ ...each, ms: null, answeredMs: null, end: "open" }]),
    true,
  ],
  ["2 of 100 were never made", hundred(2, () => []), true],
  ["2 of 100 began late", hundred(2, (each) => [{ ...each, at: each.at + 240 }]), true],
])("when %s, the run is judged right", ([, seen, isSlow]) => {
  expect(judge(seen).slow.includes("timed people")).toBe(isSlow);
});

test("slow agents make a run slow, also when the timed people are not", () => {
  const slowly = full.others.map((each) => (each.who === "agent" ? { ...each, ms: 400 } : each));

  expect(judge({ ...full, others: slowly })).toMatchObject({ slow: ["everybody", "agents"] });
});

test("slow people without a time of their own make a run slow too", () => {
  const slowly = full.others.map((each) => (each.who === "person" ? { ...each, ms: 400 } : each));

  expect(judge({ ...full, others: slowly })).toMatchObject({ slow: ["everybody", "people"] });
});

const silentAgent = ofAgent(7, goal);

const lastMinuteOf7 = full.others.flatMap(({ mark, at }) =>
  silentAgent.includes(mark) && at > from + (goal.seconds - 60) * 1000 ? [mark] : [],
);

test.for<[string, Seen, RegExp]>([
  [
    "the process that takes the times was late",
    { ...full, timed: { ...full.timed, late: { most99: 1, longest: 200 } } },
    /^the process that takes the times was late itself/u,
  ],
  [
    "an edit never had an answer",
    ended(small, [first], { end: "open", ms: null }),
    /^1 edits have no answer that says how they ended: \d+$/u,
  ],
  [
    "nobody knows of an edit in the log",
    { ...small, others: small.others.filter(({ mark }) => mark !== first) },
    /^1 edits are in the log, and nobody said that they made them: \d+$/u,
  ],
  [
    "a reader did not get to the end",
    settledWith(small, { late: ["viewer 7 at 12"] }),
    /^1 of them did not have entry \d+ in time, the last edit before the kill: viewer 7 at 12$/u,
  ],
  [
    "somebody went on after the last edit",
    {
      ...small,
      end: {
        ...small.end,
        stored: small.end.stored.map((each, at) =>
          at === 0 ? { ...each, position: small.head + 1 } : each,
        ),
      },
    },
    /^1 edits were saved after the last one: \d+$/u,
  ],
  [
    "one of 20 agents did nothing",
    {
      ...full,
      others: full.others.filter(({ mark }) => !silentAgent.includes(mark)),
      end: storedWithout(full, silentAgent),
    },
    /^1 of them saved nothing in the last part of the work: agent 7$/u,
  ],
  [
    "one of 20 agents saved nothing in the last minute",
    ended(full, lastMinuteOf7, { end: "changed" }),
    /^1 of them saved nothing in the last part of the work: agent 7$/u,
  ],
  [
    "a single edit of the agents was refused",
    ended(full, silentAgent.slice(0, 1), { end: "changed" }),
    /^the agents made (\d+) and saved \d+ of the \1 edits of the plan$/u,
  ],
  [
    "a second row of one edit stands where another is missing",
    {
      ...full,
      others: full.others.flatMap((each) =>
        each.mark === silentAgent[1] ? [] : each.mark === silentAgent[0] ? [each, each] : [each],
      ),
      end: storedWithout(full, silentAgent.slice(1, 2)),
    },
    /^the agents made 26399 and saved 26399 of the 26400 edits of the plan$/u,
  ],
  [
    "an edit was told twice",
    { ...small, others: [...small.others, ...small.others.slice(-1)] },
    /^1 edits were told more than once: \d+$/u,
  ],
  [
    "somebody made an edit of somebody else",
    {
      ...small,
      others: small.others.map((each) =>
        each.mark === first ? { ...each, who: "person" as const } : each,
      ),
    },
    /^1 edits are not in the plan of whoever made them: \d+$/u,
  ],
  [
    "the last edits of an agent were saved only after the work",
    {
      ...full,
      others: full.others.map((each) =>
        lastMinuteOf7.includes(each.mark) ? { ...each, ms: 70_000 } : each,
      ),
    },
    /^1 of them saved nothing in the last part of the work: agent 7$/u,
  ],
  [
    "an agent had too many open edits",
    ended(small, [first], { end: "too_many_unsaved" }),
    /^1 edits were not taken, because too many of that agent were open: \d+$/u,
  ],
  [
    "an agent moved fewer cards than the plan says",
    {
      ...small,
      others: small.others.map((each) => (each.mark === second ? { ...each, cards: 1 } : each)),
      end: {
        ...small.end,
        stored: small.end.stored.map((each) =>
          each.mark === second ? { ...each, cards: 1, isAsPlanned: false } : each,
        ),
      },
    },
    /^1 edits had another number of cards than the plan: \d+$/u,
  ],
  [
    "edits began after the end of the work",
    {
      ...full,
      others: full.others.map((each) =>
        each.mark === silentAgent[0] ? { ...each, at: from + goal.seconds * 1000 + 500 } : each,
      ),
    },
    /^the agents made \d+ and saved \d+ of the \d+ edits of the plan$/u,
  ],
])("measures nothing when %s", ([, seen, said]) => {
  const { broken, unsure } = judge(seen);

  expect(broken).toEqual([]);
  expect(unsure).toContainEqual(expect.stringMatching(said));
});
