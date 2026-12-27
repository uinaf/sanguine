import { expect, test } from "vite-plus/test";
import { check } from "./check.ts";
import { append, empty } from "./sample.ts";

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
