import { expect, test } from "vite-plus/test";
import { comparePart } from "../src/core.ts";
import { misfit } from "../src/damage-parts.ts";
import { fixedCases } from "../src/fixed.ts";
import { encodeSnapshotPart, Fault } from "../src/messages.ts";
import { openModel } from "../src/model.ts";
import { Run } from "../src/run.ts";
import { openWith, partsOfCopy, readPart, repack } from "../src/snapshot.ts";

const run = new Run(openModel());

for (const op of fixedCases["snapshot: wrong records of a run"] ?? []) {
  if (op.tag === "open") {
    break;
  }

  for (const input of run.plan(op).inputs) {
    run.send(input);
  }
}

const parts = partsOfCopy(run.core.state().confirmed).map(({ part }) => part);

test("a missing ancestor list is known to be missing when the next run starts", () => {
  const first = readPart(parts[0] ?? new Uint8Array());
  const second = readPart(parts[1] ?? new Uint8Array());
  const head = second?.items[0];

  if (!first || !second || head?.tag !== "run" || !head.author.agent) {
    throw new Error("the second part must continue a run");
  }

  const opened = openWith(null, first);

  if (!opened || !("next" in opened)) {
    throw new Error("the first part must fit");
  }

  const items = second.items.filter(
    (item) => item.tag !== "earlier" || item.what.case !== "ancestors",
  );

  const next = { ...head, author: { ...head.author, agent: { ...head.author.agent, run: 6 } } };
  expect(openWith(opened, { ...second, more: true, items })).not.toBeNull();
  expect(openWith(opened, { ...second, more: true, items: [...items, next] })).toBeNull();
});

test("two empty earlier values in one part make it unreadable", () => {
  const first = misfit(parts, "only_written_twice")?.[0];

  if (!first) {
    throw new Error("the first part must contain the pair");
  }

  expect(comparePart(run.core, first).fault).toBe(Fault.badPart);
  expect(readPart(first)).toBeNull();
});

test("across a cut both parts are readable but the second does not fit", () => {
  const part = readPart(parts[0] ?? new Uint8Array());
  const head = part?.items.findLast((item) => item.tag === "run");

  const at = part?.items.findIndex(
    (item) => item.tag === "earlier" && item.objectId === "d" && item.what.case === "point",
  );

  if (!part?.more || !head || at === undefined || at < 1) {
    throw new Error("the first part must have the earlier point of d");
  }

  const point = part.items[at];

  if (point?.tag !== "earlier") {
    throw new Error("expected an earlier value");
  }

  const left = repack(part, (items) => items.slice(0, at));

  const right = repack({ ...part, number: 1 }, () => [
    head,
    { ...point, what: { case: "point", writer: null, point: null } },
  ]);

  const a = left && encodeSnapshotPart(left);
  const b = right && encodeSnapshotPart(right);

  if (!a?.ok || !b?.ok) {
    throw new Error("both parts must encode");
  }

  expect(comparePart(run.core, a.bytes)).toEqual({ equal: true, more: true, fault: null });
  expect(comparePart(run.core, b.bytes)).toEqual({ equal: false, more: true, fault: null });
  const first = readPart(a.bytes);
  const second = readPart(b.bytes);
  const opened = first && openWith(null, first);

  if (!opened || !("next" in opened) || !second) {
    throw new Error("the first part must fit and the second must be readable");
  }

  expect(openWith(opened, second)).toBeNull();
});

const wrong = [
  "home_and_an_order",
  "home_and_a_point",
  "home_before_its_start",
  "deleted_before_its_start",
] as const;

test.for(wrong)("a part that says more already contradicts the run: %s", (name) => {
  const damaged = misfit(parts, name);
  expect(damaged).toHaveLength(2);
  const first = readPart(damaged?.[0] ?? new Uint8Array());
  const second = readPart(damaged?.[1] ?? new Uint8Array());

  if (!first?.more || !second) {
    throw new Error("the run must span two readable parts");
  }

  const opened = openWith(null, first);

  if (name === "deleted_before_its_start") {
    if (!opened || !("next" in opened)) {
      throw new Error("the first part has no delete");
    }

    expect(openWith(opened, { ...second, more: true })).toBeNull();
  } else {
    expect(opened).toBeNull();
  }
});
