import { expect, test } from "vite-plus/test";
import { check } from "./check.ts";
import type { Observation } from "./evidence.ts";
import { append, empty } from "./sample.ts";

function reseal(events: Array<Observation>) {
  const sequence = new Map<number, number>();
  events.forEach((event, index) => sequence.set(event.seq, index + 1));

  return events.map((event, index): Observation => {
    const seq = index + 1;

    if (event.kind === "receipt" || event.kind === "return") {
      return { ...event, seq, answer: sequence.get(event.answer) ?? event.answer };
    }

    return { ...event, seq };
  });
}

function pair() {
  const capture = empty();
  append(capture, "a", "timed", 10, 10);
  append(capture, "b", "person", 30, 10);

  return capture;
}

test("a page cannot apply the same complete set in reverse", () => {
  const c = pair();

  const first = c.events[3],
    second = c.events[8];

  if (first?.kind !== "apply" || second?.kind !== "apply") {
    throw new Error("missing application");
  }

  c.events.push(
    { ...second, observer: "viewer", seq: 11 },
    { ...first, observer: "viewer", seq: 12, atUs: 40 },
  );
  c.sealed = 12;
  expect(check(c)).toMatchObject({ code: 20, breaks: ["viewer applied 1 out of order"] });
});

test("a later invocation cannot occupy an already confirmed earlier position", () => {
  const c = pair();
  c.schedule = c.schedule.map((s) => ({ ...s, dueUs: 40 - s.dueUs, invokedUs: 40 - s.dueUs }));
  c.events = c.events.map((e) => {
    const shift = e.seq <= 5 ? 1 : -1;
    const stamp = { seq: e.seq + 5 * shift, atUs: e.atUs + 20 * shift };

    return e.kind === "receipt"
      ? { ...e, ...stamp, answer: e.answer + 5 * shift }
      : { ...e, ...stamp };
  });
  expect(check(c)).toMatchObject({
    code: 20,
    breaks: ["position 1 already observed before send: 1"],
  });
});

test("an SDK success before the first send cannot be repaired by a later save", () => {
  const c = pair();
  c.events = c.events.map((e) => {
    if (e.seq === 5) {
      return { ...e, seq: 1, atUs: 10 };
    }

    if (e.seq > 5) {
      return e;
    }

    return e.kind === "receipt"
      ? { ...e, seq: e.seq + 1, answer: e.answer + 1 }
      : { ...e, seq: e.seq + 1 };
  });
  expect(check(c)).toMatchObject({ code: 20, breaks: ["SDK saved before send: 1"] });
});

test("an entry without a call cannot disappear from the check", () => {
  const c = pair();
  c.schedule.pop();
  c.scheduled = 1;
  c.events.splice(5);
  c.sealed = 5;
  expect(check(c).gaps).toContain("unowned entry: 2");
});

test("an empty schedule cannot establish a pass", () => {
  expect(check(empty()).code).toBe(2);
});

test("continuous observers cover every position after their snapshot", () => {
  const c = pair();
  c.observers = [{ observer: "b", after: 1 }];
  expect(check(c).code).toBe(0);
  c.observers = [{ observer: "b", after: 0 }];
  expect(check(c).code).toBe(2);
});

test("the room preserves the order of two outstanding moves on one connection", () => {
  const c = empty();
  append(c, "a", "person", 10, 10);
  append(c, "a", "person", 10, 10);
  c.events = c.events.map((e) => {
    if (e.seq === 6) {
      return { ...e, seq: 1 };
    }

    if (e.seq > 6) {
      return e;
    }

    return e.kind === "receipt"
      ? { ...e, seq: e.seq + 1, answer: e.answer + 1 }
      : { ...e, seq: e.seq + 1 };
  });
  expect(check(c)).toMatchObject({ code: 20, breaks: ["connection reordered edit at 1"] });
});

test("a client cannot save for two different people", () => {
  const c = empty();
  append(c, "a", "person", 10, 10);
  append(c, "b", "person", 30, 10, { client: "a" });
  expect(check(c)).toMatchObject({ code: 20, breaks: ["client changed owner at 2"] });
});

test("an inside return cannot count as a network receipt or a timed person", () => {
  const c = empty(2);
  append(c, "bot", "agent", 10, 10);
  const slot = c.schedule[0];

  if (!slot) {
    throw new Error("missing agent");
  }

  expect(check({ ...c, schedule: [{ ...slot, group: "timed" }] }).code).toBe(2);
  const events = c.events.map((e) => (e.kind === "return" ? { ...e, kind: "receipt" } : e));
  expect(check({ ...c, events })).toMatchObject({
    code: 2,
    report: { agents: { inside: { received: 0 } } },
  });
});

test("E3: a repeated send still proves reordered edits on one connection", () => {
  const capture = empty();
  append(capture, "a", "person", 10, 10);
  append(capture, "a", "person", 10, 10);

  const events = capture.events
    .map((event) => {
      if (event.seq === 6) {
        return { ...event, seq: 1 };
      }

      if (event.seq > 6) {
        return event;
      }

      return event.kind === "receipt"
        ? { ...event, seq: event.seq + 1, answer: event.answer + 1 }
        : { ...event, seq: event.seq + 1 };
    })
    .toSorted((a, b) => a.seq - b.seq);

  const first = events[0];

  if (!first) {
    throw new Error("missing send");
  }

  capture.events = reseal([first, { ...first }, ...events.slice(1)]);
  capture.sealed = capture.events.length;
  expect(check(capture)).toMatchObject({
    code: 20,
    breaks: ["connection reordered edit at 1"],
  });
});

test("E3: ambiguous storing attempts make connection order incomplete", () => {
  const capture = empty();
  append(capture, "a", "person", 10, 10);
  append(capture, "a", "person", 10, 10);

  const events = capture.events.toSorted((a, b) => a.seq - b.seq);
  const [first, ...rest] = events;
  const secondSend = rest.find((event) => event.kind === "send");

  if (!first || !secondSend) {
    throw new Error("missing sends");
  }

  const ordered = [
    first,
    secondSend,
    { ...first },
    ...rest.filter((event) => event !== secondSend),
  ];

  const mapping = new Map<number, number>();
  ordered.forEach((event, index) => {
    if (!mapping.has(event.seq)) {
      mapping.set(event.seq, index + 1);
    }
  });
  capture.events = ordered.map((event, index): Observation => {
    const seq = index + 1;

    if (event.kind === "receipt" || event.kind === "return") {
      return { ...event, seq, answer: mapping.get(event.answer) ?? event.answer };
    }

    return { ...event, seq };
  });
  capture.sealed = capture.events.length;
  expect(check(capture)).toMatchObject({
    code: 2,
    gaps: ["ambiguous connection order: 1"],
    breaks: [],
  });
});

test("E3: a repeated send before the answers still keeps connection order", () => {
  const capture = empty();
  append(capture, "a", "person", 10, 10);
  append(capture, "a", "person", 10, 10);

  const events = capture.events.toSorted((a, b) => a.seq - b.seq);
  const [first, ...rest] = events;
  const secondSend = rest.find((event) => event.kind === "send");

  if (!first || !secondSend) {
    throw new Error("missing sends");
  }

  const ordered = [
    first,
    { ...first },
    secondSend,
    ...rest.filter((event) => event !== secondSend),
  ];

  const mapping = new Map<number, number>();
  ordered.forEach((event, index) => {
    if (!mapping.has(event.seq)) {
      mapping.set(event.seq, index + 1);
    }
  });
  capture.events = ordered.map((event, index): Observation => {
    const seq = index + 1;

    if (event.kind === "receipt" || event.kind === "return") {
      return { ...event, seq, answer: mapping.get(event.answer) ?? event.answer };
    }

    return { ...event, seq };
  });
  capture.sealed = capture.events.length;
  expect(check(capture)).toMatchObject({ code: 0, gaps: [], breaks: [] });
});
