import { RefusalReason } from "@sanguine.build/proto/v1";
import { expect, test } from "vite-plus/test";

import { check } from "./check.ts";
import type { Observation, Slot } from "./evidence.ts";
import { append, empty, move } from "./sample.ts";

function saved(delay = 250_000) {
  const capture = empty();
  append(capture, "a", "timed", 100, delay);

  return capture;
}

const one = move(1);
const sdk: Observation = { kind: "sdk", slot: "1", outcome: "saved", seq: 5, atUs: 250_100 };

const slot: Slot = {
  id: "1",
  dueUs: 100,
  invokedUs: 100,
  intent: one.intent,
  caller: "a",
  group: "timed",
  path: "wire",
};

test("a delayed invocation still counts 250 ms from the plan", () => {
  for (const [extra, expected] of [
    [250_000, 0],
    [250_001, 1],
  ] as const) {
    const capture = empty();
    append(capture, "a", "timed", 100, 1);
    const slot = capture.schedule[0];

    if (!slot) {
      throw new Error("missing timed slot");
    }

    slot.invokedUs = 100_100;
    const at = 100 + extra;
    capture.events = capture.events.map((event) => ({
      ...event,
      atUs: event.kind === "send" ? 100_101 : at,
    }));
    const result = check(capture);
    expect(result.code).toBe(expected);
    expect(result.report.timedFive.wire.within250ms).toBe(expected === 0 ? 1 : 0);
  }
});

test("only the caller's missing application leaves the stream incomplete", () => {
  const capture = saved(1);
  capture.events = capture.events
    .filter((event) => event.kind !== "apply")
    .map((event, index) => {
      const seq = index + 1;

      if (event.kind === "receipt" || event.kind === "return") {
        return { ...event, seq, answer: 2 };
      }

      return { ...event, seq };
    });
  capture.sealed = capture.events.length;
  expect(check(capture)).toMatchObject({
    code: 2,
    gaps: ["missing application: 1"],
    breaks: [],
  });
});

test("the deadline includes 250 ms from the plan, even when the send waited", () => {
  const onTime = saved();
  onTime.events.reverse();
  expect(check(onTime).code).toBe(0);
  const late = saved(250_001);
  late.events[0] = {
    kind: "send",
    seq: 1,
    connection: "a",
    caller: "a",
    bytes: one.send,
    atUs: 250_100,
  };
  expect(check(late).code).toBe(1);
});

test("the timed five are part of people; an inside receipt never enters wire totals", () => {
  const capture = empty(2);
  append(capture, "a", "timed", 100, 250_000);
  append(capture, "bot", "agent", 300_000, 8);
  capture.schedule.push({
    id: "unissued",
    caller: "b",
    group: "person",
    intent: one.intent,
    path: "wire",
    dueUs: 100,
  });
  capture.scheduled += 1;
  const result = check(capture);
  expect(result.code).toBe(1);
  expect(result.report.people.wire).toEqual({ planned: 2, received: 1, within250ms: 1 });
  expect(result.report.timedFive.wire.planned).toBe(1);
  expect(result.report.agents.inside.within250ms).toBe(1);
  expect(result.report.all.wire).toEqual(result.report.people.wire);
});

test("a lost answer costs a miss even with the SDK, application and log", () => {
  const capture = saved();
  capture.events.splice(2, 1);
  capture.events = capture.events.map((e, i) => ({ ...e, seq: i + 1 }));
  capture.sealed = 4;
  expect(check(capture).code).toBe(1);
  expect(check(capture).report.all.wire.received).toBe(0);
});

test("a sealed empty log contradicts SDK success even without an answer", () => {
  const capture = saved();
  capture.events = [
    { kind: "send", seq: 1, connection: "a", caller: "a", bytes: one.send, atUs: 100 },
    { ...sdk, seq: 2 },
  ];
  capture.sealed = 2;
  capture.entries = [];
  capture.index = [];
  capture.head = 0;
  expect(check(capture).code).toBe(20);
  capture.head = null;
  expect(check(capture).code).toBe(2);
});

test("SDK and room cannot disagree even when other evidence is missing", () => {
  const capture = saved();
  capture.events.push({ ...sdk, seq: 6, outcome: "refused" });
  capture.sealed = null;
  capture.entries = [];
  expect(check(capture)).toMatchObject({ code: 20, breaks: ["contradictory results: 1"] });
});

test("a disconnect after a save invalidates steady evidence; a gap outranks a miss", () => {
  for (const delay of [1, 250_001]) {
    const capture = saved(delay);
    capture.events.push({
      kind: "disconnect",
      seq: 6,
      connection: "a",
      atUs: 300_000,
      planned: false,
    });
    capture.sealed = 6;
    expect(check(capture).code).toBe(2);
  }
});

test("all event omissions and partial journal reads are incomplete", () => {
  const capture = saved();

  for (const e of capture.events) {
    expect(
      check({ ...capture, events: capture.events.filter((other) => other !== e) }).code,
      e.kind,
    ).toBe(2);
  }

  expect(check({ ...capture, entries: [] }).code).toBe(2);
  expect(check({ ...capture, index: [] }).code).toBe(2);
  expect(check({ ...capture, schedule: [] }).code).toBe(2);
  expect(check({ ...capture, sealed: null }).code).toBe(2);
});

test("same digest at another identity cannot witness the save", () => {
  const capture = saved();
  capture.index = [{ ...one.index, random: move(2).index.random, position: 1 }];
  expect(check(capture).code).toBe(20);
});

test("a repeated application differs from the same entry on another page", () => {
  const capture = saved();

  const apply: Observation = {
    kind: "apply",
    observer: "b",
    seq: 6,
    atUs: 250_100,
    position: 1,
    bytes: one.entry,
  };

  capture.events.push(apply);
  capture.sealed = 6;
  expect(check(capture).code).toBe(0);
  capture.events.push({ ...apply, seq: 7 });
  expect(check(capture).code).toBe(20);
});

test("byte equality is stronger than the digest and position", () => {
  const capture = saved();
  capture.events[3] = {
    kind: "apply",
    observer: "a",
    seq: 4,
    atUs: 250_100,
    position: 1,
    bytes: `${one.entry}f80701`,
  };
  expect(check(capture).code).toBe(20);
});

test("neither a duplicate index row nor a second copy of a log entry can disappear into a map", () => {
  const capture = saved();
  expect(check({ ...capture, index: [...capture.index, ...capture.index] }).code).toBe(20);
  expect(
    check({ ...capture, entries: [...capture.entries, { position: 2, bytes: one.entry }] }).code,
  ).toBe(20);
});

test("a wrong saved position breaks the promise even if the receipt is absent", () => {
  const capture = saved();
  const bytes = one.answer({ case: "saved", value: { position: 2 } });
  capture.events[1] = { kind: "answer", seq: 2, atUs: 250_100, connection: "a", bytes };
  expect(check(capture).code).toBe(20);
});

test("overlap on one page matches full coordinates; identical plans are ambiguous", () => {
  const capture = saved(1);
  append(capture, "a", "timed", 100, 1);
  const [send, answer, receipt, apply, end, second, ...rest] = capture.events;

  if (!send || !answer || receipt?.kind !== "receipt" || !apply || !end || !second) {
    throw new Error("missing sample");
  }

  capture.events = [send, second, answer, { ...receipt, answer: 3 }, apply, end, ...rest].map(
    (e, i) => ({ ...e, seq: i + 1 }),
  );
  expect(check(capture).code).toBe(0);
  capture.schedule[1] = { ...slot, id: "2" };
  expect(check(capture).code).toBe(2);
});

test("E3: the old number saved another edit, the new client saves the pending edit", () => {
  const capture = saved(1);
  const next = move(2);
  const renamed = append(capture, "b", "person", 102, 1);
  capture.schedule.push({ ...slot, id: "pending", caller: "b", intent: next.intent });
  capture.schedule.splice(1, 1);
  const reused = next.answer({ case: "refused", value: { reason: RefusalReason.numberReused } });
  const answer = renamed.answer({ case: "saved", value: { position: 2 } });
  capture.events.splice(5);
  capture.events.push(
    { kind: "send", seq: 6, atUs: 102, caller: "b", connection: "old", bytes: next.send },
    { kind: "answer", seq: 7, atUs: 102, connection: "old", bytes: reused },
    { kind: "receipt", seq: 8, atUs: 102, connection: "old", bytes: reused, answer: 7 },
    { kind: "send", seq: 9, atUs: 103, caller: "b", connection: "new", bytes: renamed.send },
    { kind: "answer", seq: 10, atUs: 103, connection: "new", bytes: answer },
    { kind: "receipt", seq: 11, atUs: 103, connection: "new", bytes: answer, answer: 10 },
    { kind: "apply", seq: 12, atUs: 103, observer: "b", position: 2, bytes: renamed.entry },
    { ...sdk, slot: "pending", seq: 13, atUs: 103 },
  );
  capture.sealed = 13;
  expect(check(capture).code).toBe(0);
});

test("a local refusal and a later explicit retry have different SDK outcomes", () => {
  const capture = saved();
  capture.schedule.unshift({ ...slot, id: "early", dueUs: 0, invokedUs: 0 });
  capture.schedule[1] = { ...slot, retryOf: "early" };
  capture.scheduled = 2;
  capture.events.unshift({ ...sdk, slot: "early", atUs: 0, seq: 1, outcome: "local" });
  capture.events = capture.events.map((e, i) =>
    e.kind === "receipt" ? { ...e, seq: i + 1, answer: 3 } : { ...e, seq: i + 1 },
  );
  capture.sealed = 6;
  expect(check(capture)).toMatchObject({
    code: 1,
    report: { people: { wire: { planned: 2, received: 1 } } },
  });
});

test("E15: changed settles the old call before an agent reads again and moves", () => {
  const capture = empty(2);
  append(capture, "a", "person", 100, 10);
  const agent = { personId: "owner", run: 2 };
  const stale = move(9, "bot", 1, "bot", undefined, { madeAt: 2, agent });
  const bytes = stale.answer({ case: "refused", value: { reason: RefusalReason.changed } });
  capture.schedule.push({
    id: "stale",
    caller: "bot",
    personId: "owner",
    group: "agent",
    path: "inside",
    dueUs: 120,
    invokedUs: 120,
    intent: stale.intent,
  });
  capture.scheduled++;
  capture.events.push(
    { kind: "send", seq: 6, atUs: 121, connection: "bot", caller: "bot", bytes: stale.send },
    { kind: "answer", seq: 7, atUs: 122, connection: "bot", bytes },
    { kind: "return", seq: 8, atUs: 123, connection: "bot", bytes, answer: 7 },
    { kind: "sdk", seq: 9, atUs: 124, slot: "stale", outcome: "refused" },
  );
  append(capture, "bot", "agent", 130, 10, { agent, number: 2 });
  expect(check(capture)).toMatchObject({
    code: 1,
    report: { agents: { inside: { planned: 2, received: 1 } } },
  });
});

test("a reconnect can advance the floor and supersede a lost refusal", () => {
  const c = empty();
  append(c, "a", "person", 100, 10, { number: 2, oldestOpenEdit: 2 });
  const first = move(1, "a", 2);
  const bytes = first.answer({ case: "refused", value: { reason: RefusalReason.changed } });
  c.events = c.events.map((e) =>
    e.kind === "receipt"
      ? { ...e, seq: e.seq + 3, answer: e.answer + 3 }
      : { ...e, seq: e.seq + 3 },
  );
  c.events.unshift(
    { kind: "send", seq: 1, atUs: 100, connection: "old", caller: "a", bytes: first.send },
    { kind: "answer", seq: 2, atUs: 100, connection: "old", bytes },
    { kind: "disconnect", seq: 3, atUs: 100, connection: "old", planned: true },
  );
  c.sealed = 8;
  expect(check(c).code).toBe(0);
});

function retryCapture(retryMadeAt: number, extraMadeAt?: number) {
  const capture = empty();
  append(capture, "a", "person", 10, 1);
  const previous = { x: 1, y: 64, writer: "a" };
  const first = move(2, "a", 2, "a", previous, { madeAt: 1, oldestOpenEdit: 2 });
  const retry = move(2, "a", 3, "a", previous, { madeAt: retryMadeAt, oldestOpenEdit: 2 });
  const refused = first.answer({ case: "refused", value: { reason: RefusalReason.changed } });
  const saved = retry.answer({ case: "saved", value: { position: 2 } });

  if (extraMadeAt !== undefined) {
    const extra = move(2, "b", 1, "a", previous, { madeAt: extraMadeAt });
    capture.events.push({
      kind: "send",
      seq: capture.events.length + 1,
      atUs: 20,
      connection: "other",
      caller: "a",
      bytes: extra.send,
    });
  }

  const base = capture.events.length;
  capture.schedule.push(
    {
      id: "2",
      caller: "a",
      group: "person",
      path: "wire",
      dueUs: 20,
      invokedUs: 20,
      intent: first.intent,
    },
    {
      id: "3",
      caller: "a",
      group: "person",
      path: "wire",
      dueUs: 30,
      invokedUs: 30,
      intent: first.intent,
      retryOf: "2",
    },
  );
  capture.scheduled += 2;
  capture.events.push(
    { kind: "send", seq: base + 1, atUs: 21, connection: "a", caller: "a", bytes: first.send },
    { kind: "answer", seq: base + 2, atUs: 22, connection: "a", bytes: refused },
    { kind: "receipt", seq: base + 3, atUs: 22, connection: "a", bytes: refused, answer: base + 2 },
    { kind: "sdk", seq: base + 4, atUs: 22, slot: "2", outcome: "refused" },
    { kind: "send", seq: base + 5, atUs: 31, connection: "a", caller: "a", bytes: retry.send },
    { kind: "answer", seq: base + 6, atUs: 32, connection: "a", bytes: saved },
    { kind: "receipt", seq: base + 7, atUs: 32, connection: "a", bytes: saved, answer: base + 6 },
    { kind: "apply", seq: base + 8, atUs: 32, observer: "a", position: 2, bytes: retry.entry },
    { kind: "sdk", seq: base + 9, atUs: 32, slot: "3", outcome: "saved" },
  );
  capture.entries.push({ position: 2, bytes: retry.entry });
  capture.index.push({ position: 2, ...retry.index });
  capture.head = 2;
  capture.sealed = capture.events.length;

  return capture;
}

test("E2: an explicit retry with another edit id contradicts the edit", () => {
  expect(check(retryCapture(0))).toMatchObject({
    code: 20,
    breaks: ["changed retry edit: 3"],
  });
});

test("an explicit retry keeps its edit id when it renumbers", () => {
  expect(check(retryCapture(1))).toMatchObject({ code: 1, gaps: [], breaks: [] });
});

test.each([0, 1])("a retry matching either ambiguous send is incomplete: %i", (madeAt) => {
  const result = check(retryCapture(madeAt, 0));
  expect(result.gaps).toContain("ambiguous edit: 2");
  expect(result.breaks).toEqual([]);
  expect(result.code).toBe(2);
});
