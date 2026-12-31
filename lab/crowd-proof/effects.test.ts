import {
  decodeClientMessage,
  decodeEntry,
  encodeEntry,
  type PointSet,
  type SavedEdit,
} from "@sanguine.build/proto/v1";
import { expect, test } from "vite-plus/test";

import { check } from "./check.ts";
import { effects, type Sent } from "./effects.ts";
import type { Evidence } from "./evidence.ts";
import { append, empty } from "./sample.ts";

function replay(capture: Evidence) {
  const edits = new Map<number, Sent>();

  for (const event of capture.events) {
    if (event.kind !== "send") {
      continue;
    }

    const sent = decodeClientMessage(Buffer.from(event.bytes, "hex"));

    if (!sent.ok || sent.value.kind.case !== "edit") {
      throw new Error("missing sent edit");
    }

    const personId = capture.schedule[edits.size]?.personId;
    edits.set(capture.after + edits.size + 1, {
      edit: sent.value.kind.value,
      caller: event.caller,
      ...(personId ? { personId } : null),
      oldestOpenEdit: sent.value.oldestOpenEdit,
    });
  }

  function inspect() {
    const gaps: Array<string> = [];
    const breaks: Array<string> = [];
    effects(capture, edits, { gap: (why) => gaps.push(why), broken: (why) => breaks.push(why) });

    return { gaps, breaks };
  }

  return { edits, inspect };
}

function sample() {
  const capture = empty();
  append(capture, "a", "timed", 10, 1);
  const second = append(capture, "b", "person", 20, 1, { client: "tab" });
  append(capture, "b", "person", 30, 1, { client: "tab" });

  function replace(
    point: Partial<PointSet>,
    writers = [{ id: "b" }, { id: "a" }],
    fields: Partial<SavedEdit> = {},
  ) {
    const decoded = decodeEntry(Buffer.from(second.entry, "hex"));

    if (!decoded.ok || decoded.value.kind.case !== "edit") {
      throw new Error("missing saved edit");
    }

    const saved = decoded.value.kind.value;
    const change = saved.changes[0]?.kind;

    if (change?.case !== "pointSet") {
      throw new Error("missing point");
    }

    const encoded = encodeEntry({
      ...decoded.value,
      writers,
      kind: {
        case: "edit",
        value: {
          ...saved,
          changes: [{ kind: { case: "pointSet", value: { ...change.value, ...point } } }],
          ...fields,
        },
      },
    });

    if (!encoded.ok) {
      throw new Error(encoded.refusal.field);
    }

    capture.entries[1] = { position: 2, bytes: Buffer.from(encoded.bytes).toString("hex") };
  }

  return { capture, ...replay(capture), replace };
}

test("R5: matching application and journal bytes cannot hide a wrong point", () => {
  const { capture, replace } = sample();
  expect(check(capture).code).toBe(0);
  replace({ point: { x: 999, y: 64 } });
  const row = capture.entries[1];

  if (!row) {
    throw new Error("missing changed entry");
  }

  capture.events = capture.events.map((e) =>
    e.kind === "apply" && e.position === row.position ? { ...e, bytes: row.bytes } : e,
  );
  expect(check(capture)).toMatchObject({ code: 20, breaks: ["wrong point effect at 2:0"] });
});

test("E13: the agent run and responsible person identify both the writer and its successor's predecessor", () => {
  const capture = empty(3);
  append(capture, "bot", "agent", 10, 1, { agent: { personId: "a", run: 2 } });
  append(capture, "bot", "agent", 20, 1, { agent: { personId: "a", run: 3 } });
  append(capture, "a", "person", 30, 1);
  expect(check(capture).code).toBe(0);
  const slot = capture.schedule[0];

  if (!slot) {
    throw new Error("missing agent");
  }

  slot.personId = "other";
  expect(check(capture)).toMatchObject({
    code: 20,
    breaks: ["wrong point writers at 4", "client changed owner at 5", "wrong point writers at 5"],
  });
});

test("E15: an agent cannot overwrite an unseen move by another writer", () => {
  const capture = empty(2);
  append(capture, "a", "person", 10, 1);
  append(capture, "bot", "agent", 20, 1);
  const { edits, inspect } = replay(capture);
  const sent = edits.get(4);

  if (!sent) {
    throw new Error("missing agent move");
  }

  expect(sent.edit).toMatchObject({ run: 2, countsIn: "history", changes: [{ seenUpTo: 3 }] });
  expect(inspect()).toEqual({ gaps: [], breaks: [] });
  const changes = sent.edit.changes.map((change) => ({ ...change, seenUpTo: 2 }));
  edits.set(4, { ...sent, edit: { ...sent.edit, changes } });
  expect(inspect().breaks).toEqual(["unseen point at 4:0"]);
  edits.set(4, { ...sent, edit: { ...sent.edit, countsIn: "other" } });
  expect(inspect().breaks).toEqual(["wrong agent run at 4"]);
});

test("E13: replay follows log positions across callers and repeated writes by one caller", () => {
  const { capture, inspect } = sample();
  capture.entries.reverse();
  expect(inspect()).toEqual({ gaps: [], breaks: [] });
  capture.seed = [{ objectId: "card", x: 0, y: 1, writer: "seed" }];
  expect(inspect().breaks).toEqual(["wrong point predecessor at 1:0"]);
});

test("R5: a valid digest cannot hide a different object, point or change count", () => {
  const { replace, inspect } = sample();

  for (const value of [
    { objectId: "other" },
    { point: { x: 9, y: 64 } },
    { point: { x: 2, y: 7 } },
  ]) {
    replace(value);
    expect(inspect().breaks).toEqual(["wrong point effect at 2:0"]);
  }

  replace({}, undefined, { changes: [] });
  expect(inspect().breaks).toContain("wrong change count at 2");
});

test("E13: replay checks the replaced point, writer number and full writer list", () => {
  const { replace, inspect } = sample();
  replace({ replaced: { x: 0, y: 0 } });
  expect(inspect().breaks).toEqual(["wrong point predecessor at 2:0"]);
  replace({ replacedWriter: 1 });
  expect(inspect().breaks).toEqual(["wrong point predecessor at 2:0"]);

  for (const ids of [
    ["tab", "a"],
    ["b", "seed"],
    ["b", "a", "a"],
  ]) {
    replace(
      {},
      ids.map((id) => ({ id })),
    );
    expect(inspect().breaks).toEqual(["wrong point writers at 2"]);
  }
});

test("E4: a saved floor cannot advance beyond the sent floor by itself", () => {
  const { replace, inspect } = sample();
  replace({}, undefined, { oldestOpenEdit: 2 });
  expect(inspect().breaks).toEqual(["wrong saved edit at 2"]);
});

test("E3 and E4: numbers can arrive out of order, once each, within the window", () => {
  const capture = empty();
  append(capture, "a", "person", 10, 1, { number: 2000 });
  append(capture, "a", "person", 20, 1, { number: 2 });
  expect(replay(capture).inspect()).toEqual({ gaps: [], breaks: [] });
  append(capture, "a", "person", 30, 1, { number: 2 });
  append(capture, "a", "person", 40, 1, { number: 2001 });
  expect(replay(capture).inspect().breaks).toEqual([
    "wrong saved edit at 3",
    "wrong saved edit at 4",
  ]);
});

test("E4: cap the sent floor at the edit number and keep the previous floor on a late message", () => {
  const capture = empty();
  append(capture, "a", "person", 10, 1, { number: 2, oldestOpenEdit: 3 });
  append(capture, "a", "person", 20, 1, { number: 3, oldestOpenEdit: 2 });
  const { edits, inspect } = replay(capture);
  const sent = edits.get(2);

  if (!sent) {
    throw new Error("missing second move");
  }

  edits.set(2, { ...sent, oldestOpenEdit: 1 });
  expect(inspect()).toEqual({ gaps: [], breaks: [] });
  append(capture, "a", "person", 30, 1, { number: 1 });
  expect(replay(capture).inspect().breaks).toEqual(["wrong saved edit at 3"]);
});

test("a missing send leaves the next predecessor unknown", () => {
  const { edits, inspect } = sample();
  edits.delete(2);
  expect(inspect()).toEqual({ gaps: ["incomplete point history at 2"], breaks: [] });
});

test("an absent or ambiguous seed cannot establish a predecessor", () => {
  const { capture, inspect } = sample();
  capture.seed.push(...capture.seed);
  expect(inspect()).toEqual({ gaps: ["ambiguous seed: card"], breaks: [] });
  capture.seed = [];
  expect(inspect()).toEqual({ gaps: ["missing seed: card"], breaks: [] });
});
