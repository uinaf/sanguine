import { expect, test } from "vite-plus/test";
import { check } from "./check.ts";
import type { Observation } from "./evidence.ts";
import { append, empty, move } from "./sample.ts";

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

test("E3: candidates must fit the stored oldest-open floor", () => {
  const capture = empty();
  const firstA = move(1, "a", 2, "a", undefined, { madeAt: 0, oldestOpenEdit: 1 });
  const secondA = move(1, "a", 2, "a", undefined, { madeAt: 0, oldestOpenEdit: 2 });
  const previous = { x: 1, y: 64, writer: "a" };
  const b = move(2, "a", 3, "a", previous, { madeAt: 1, oldestOpenEdit: 2 });
  const savedA = secondA.answer({ case: "saved", value: { position: 1 } });
  const savedB = b.answer({ case: "saved", value: { position: 2 } });
  capture.schedule = [
    {
      id: "1",
      caller: "a",
      group: "person",
      path: "wire",
      dueUs: 10,
      invokedUs: 10,
      intent: firstA.intent,
    },
    {
      id: "2",
      caller: "a",
      group: "person",
      path: "wire",
      dueUs: 10,
      invokedUs: 10,
      intent: b.intent,
    },
  ];
  capture.scheduled = 2;
  capture.events = [
    { kind: "send", seq: 1, atUs: 11, connection: "a", caller: "a", bytes: firstA.send },
    { kind: "send", seq: 2, atUs: 12, connection: "a", caller: "a", bytes: b.send },
    { kind: "send", seq: 3, atUs: 13, connection: "a", caller: "a", bytes: secondA.send },
    { kind: "answer", seq: 4, atUs: 20, connection: "a", bytes: savedA },
    { kind: "receipt", seq: 5, atUs: 20, connection: "a", bytes: savedA, answer: 4 },
    { kind: "apply", seq: 6, atUs: 20, observer: "a", position: 1, bytes: secondA.entry },
    { kind: "sdk", seq: 7, atUs: 20, slot: "1", outcome: "saved" },
    { kind: "answer", seq: 8, atUs: 21, connection: "a", bytes: savedB },
    { kind: "receipt", seq: 9, atUs: 21, connection: "a", bytes: savedB, answer: 8 },
    { kind: "apply", seq: 10, atUs: 21, observer: "a", position: 2, bytes: b.entry },
    { kind: "sdk", seq: 11, atUs: 21, slot: "2", outcome: "saved" },
  ];
  capture.entries = [
    { position: 1, bytes: secondA.entry },
    { position: 2, bytes: b.entry },
  ];
  capture.index = [
    { position: 1, ...secondA.index },
    { position: 2, ...b.index },
  ];
  capture.head = 2;
  capture.sealed = 11;
  expect(check(capture)).toMatchObject({
    code: 20,
    gaps: [],
    breaks: ["connection reordered edit at 1"],
  });
});

test("E3: bounded order search handles repeated sends before reversed saves", () => {
  const capture = empty();

  for (let index = 0; index < 32; index += 1) {
    append(capture, "a", "person", (index + 1) * 10, 1);
  }

  const last = capture.schedule.at(-1);

  if (!last) {
    throw new Error("missing last slot");
  }

  last.dueUs = 310;
  last.invokedUs = 310;

  const events = capture.events.toSorted((a, b) => a.seq - b.seq);
  const blocks: Array<Array<Observation>> = [];

  for (let index = 0; index < 32; index += 1) {
    blocks.push(events.slice(index * 5, index * 5 + 5));
  }

  const ordered: Array<Observation> = [];

  for (const block of blocks.slice(0, 30)) {
    const send = block[0];

    if (!send) {
      throw new Error("missing send");
    }

    ordered.push(send, { ...send }, ...block.slice(1));
  }

  const prefix31 = blocks[30];
  const prefix32 = blocks[31];
  const send31 = prefix31?.[0];
  const send32 = prefix32?.[0];

  if (!send31 || !send32 || !prefix31 || !prefix32) {
    throw new Error("missing suffix sends");
  }

  ordered.push(
    { ...send32, atUs: send31.atUs },
    { ...send32, atUs: send31.atUs },
    send31,
    { ...send31 },
    ...prefix31.slice(1),
    ...prefix32.slice(1),
  );
  capture.events = reseal(ordered);
  capture.sealed = capture.events.length;
  expect(check(capture)).toMatchObject({
    code: 20,
    gaps: [],
    breaks: ["connection reordered edit at 31"],
  });
});

function multiConnectionCapture(prefix: number, connections: "independent" | "shared" | "mixed") {
  const capture = empty();
  const length = prefix + (connections === "mixed" ? 4 : 2);

  for (let index = 0; index < length; index += 1) {
    append(capture, "a", "person", (index + 1) * 10, 1);
  }

  const events = capture.events.toSorted((a, b) => a.seq - b.seq);
  const blocks: Array<Array<Observation>> = [];

  for (let index = 0; index < length; index += 1) {
    blocks.push(events.slice(index * 5, index * 5 + 5));
  }

  const ordered: Array<Observation> = [];

  for (let index = 0; index < prefix; index += 1) {
    const block = blocks[index];
    const send = block?.[0];
    const answer = block?.[1];
    const receipt = block?.[2];

    if (
      !block ||
      !send ||
      !answer ||
      !receipt ||
      send.kind !== "send" ||
      answer.kind !== "answer" ||
      receipt.kind !== "receipt"
    ) {
      throw new Error("missing prefix");
    }

    const first = connections === "independent" ? `p${index}a` : "x";
    const second = connections === "independent" ? `p${index}b` : "y";
    ordered.push(
      { ...send, connection: first },
      { ...send, connection: second },
      { ...answer, connection: first },
      { ...receipt, connection: first },
      ...block.slice(3),
    );
  }

  for (let index = prefix; index < length; index += 2) {
    const before = blocks[index];
    const after = blocks[index + 1];
    const sendBefore = before?.[0];
    const sendAfter = after?.[0];
    const answerBefore = before?.[1];
    const receiptBefore = before?.[2];
    const answerAfter = after?.[1];
    const receiptAfter = after?.[2];

    if (
      !before ||
      !after ||
      !sendBefore ||
      !sendAfter ||
      !answerBefore ||
      !receiptBefore ||
      !answerAfter ||
      !receiptAfter ||
      sendBefore.kind !== "send" ||
      sendAfter.kind !== "send" ||
      answerBefore.kind !== "answer" ||
      receiptBefore.kind !== "receipt" ||
      answerAfter.kind !== "answer" ||
      receiptAfter.kind !== "receipt"
    ) {
      throw new Error("missing suffix");
    }

    const connection = connections === "independent" || index > prefix ? "tail" : "x";
    const time = sendAfter.atUs;
    ordered.push(
      { ...sendAfter, connection, atUs: time },
      { ...sendAfter, connection, atUs: time },
      { ...sendBefore, connection, atUs: time },
      { ...sendBefore, connection, atUs: time },
      { ...answerBefore, connection, atUs: time },
      { ...receiptBefore, connection, atUs: time },
      ...before.slice(3).map((event) => ({ ...event, atUs: time })),
      { ...answerAfter, connection, atUs: time },
      { ...receiptAfter, connection, atUs: time },
      ...after.slice(3).map((event) => ({ ...event, atUs: time })),
    );
  }

  capture.events = reseal(ordered);
  capture.sealed = capture.events.length;

  return capture;
}

test("E3: independent choices do not multiply the order search", () => {
  const capture = multiConnectionCapture(17, "independent");
  expect(check(capture)).toMatchObject({
    code: 20,
    gaps: [],
    breaks: ["connection reordered edit at 18"],
  });
});

test("E3: an exhausted order search is incomplete", () => {
  const capture = multiConnectionCapture(17, "shared");
  expect(check(capture)).toMatchObject({
    code: 2,
    gaps: ["ambiguous connection order: 18"],
    breaks: [],
  });
});

test("E3: an exhausted search cannot hide an independent reversal", () => {
  const result = check(multiConnectionCapture(17, "mixed"));
  expect(result.code).toBe(20);
  expect(result.breaks).toEqual(["connection reordered edit at 18"]);
});

function floorGapCapture(missing: boolean) {
  const capture = empty();
  const earlier = move(1, "a", 4, "a", undefined, { madeAt: 0, oldestOpenEdit: 2 });

  const firstA = move(
    2,
    "a",
    2,
    "a",
    { x: 1, y: 64, writer: "a" },
    { madeAt: 1, oldestOpenEdit: 1 },
  );

  const secondA = move(
    2,
    "a",
    2,
    "a",
    { x: 1, y: 64, writer: "a" },
    { madeAt: 1, oldestOpenEdit: 2 },
  );

  const b = move(3, "a", 3, "a", { x: 2, y: 64, writer: "a" }, { madeAt: 2, oldestOpenEdit: 2 });
  const savedA = secondA.answer({ case: "saved", value: { position: 2 } });
  const savedB = b.answer({ case: "saved", value: { position: 3 } });
  capture.schedule = [
    {
      id: "A",
      caller: "a",
      group: "person",
      path: "wire",
      dueUs: 10,
      invokedUs: 10,
      intent: firstA.intent,
    },
    {
      id: "B",
      caller: "a",
      group: "person",
      path: "wire",
      dueUs: 10,
      invokedUs: 10,
      intent: b.intent,
    },
  ];
  capture.scheduled = 2;
  capture.events = [
    { kind: "send", seq: 1, atUs: 11, connection: "a", caller: "a", bytes: firstA.send },
    { kind: "send", seq: 2, atUs: 12, connection: "a", caller: "a", bytes: b.send },
    { kind: "send", seq: 3, atUs: 13, connection: "a", caller: "a", bytes: secondA.send },
    { kind: "answer", seq: 4, atUs: 20, connection: "a", bytes: savedA },
    { kind: "receipt", seq: 5, atUs: 20, connection: "a", bytes: savedA, answer: 4 },
    { kind: "apply", seq: 6, atUs: 20, observer: "a", position: 2, bytes: secondA.entry },
    { kind: "sdk", seq: 7, atUs: 20, slot: "A", outcome: "saved" },
    { kind: "answer", seq: 8, atUs: 21, connection: "a", bytes: savedB },
    { kind: "receipt", seq: 9, atUs: 21, connection: "a", bytes: savedB, answer: 8 },
    { kind: "apply", seq: 10, atUs: 21, observer: "a", position: 3, bytes: b.entry },
    { kind: "sdk", seq: 11, atUs: 21, slot: "B", outcome: "saved" },
  ];
  capture.entries = [
    ...(missing ? [] : [{ position: 1, bytes: earlier.entry }]),
    { position: 2, bytes: secondA.entry },
    { position: 3, bytes: b.entry },
  ];
  capture.index = [
    ...(missing ? [] : [{ position: 1, ...earlier.index }]),
    { position: 2, ...secondA.index },
    { position: 3, ...b.index },
  ];
  capture.head = 3;
  capture.sealed = 11;

  return capture;
}

test("a floor gap keeps order uncertainty incomplete", () => {
  for (const missing of [false, true]) {
    const result = check(floorGapCapture(missing));
    expect(result).toMatchObject({ code: 2, breaks: [] });
    expect(result.gaps).toContain("ambiguous connection order: 2");
  }
});
