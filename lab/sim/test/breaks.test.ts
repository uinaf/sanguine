import { join } from "node:path";

import { expect, test } from "vite-plus/test";

import { findStrangers, nameSeen, type Run } from "../src/breaks.ts";

const promise = "every-edit-ends";
const usual: Run = { code: 0, problem: "", troubles: [], digest: "usual", gaps: [] };
const stopped = { tag: "crashed", seen: "the room stopped" };
const late = { tag: "timed out", seen: "one story ran longer than 60 s" };
const broken = (id: string) => ({ tag: "broken" as const, promise: id, what: "never ended" });
const whole: Run = { ...usual, code: 3, digest: "other", troubles: [stopped] };
const cut: Run = { ...usual, code: 4, digest: "", troubles: [late] };

test("a stop counts only when the look after it ended", () => {
  expect(nameSeen(promise, usual, whole, { ...usual, digest: "look" }).tag).toBe("stopped");
  expect(nameSeen(promise, usual, whole, cut)).toMatchObject({
    tag: "could not run",
    says: "a run did not end: one story ran longer than 60 s",
  });
  expect(
    nameSeen(promise, usual, whole, { ...cut, troubles: [], problem: "killed" }),
  ).toMatchObject({ tag: "could not run", says: "a run did not end: killed" });
});

test("a look whose stories timed out confirms nothing, also when it has a digest", () => {
  const look: Run = { ...cut, digest: "look" };
  const seen = (more: Partial<Run>) => nameSeen(promise, usual, whole, { ...look, ...more }).tag;

  expect(seen({})).toBe("could not run");
  expect(seen({ code: 20, troubles: [broken("same-canvas"), late] })).toBe("could not run");
  expect(seen({ troubles: [] })).toBe("could not run");
  expect(seen({ code: 6, troubles: [] })).toBe("stopped");
  expect(seen({ code: 20, troubles: [broken("same-canvas")] })).toBe("another promise");
});

test("a story that timed out is no forbidden step", () => {
  const slow: Run = { ...whole, code: 4, troubles: [late] };

  expect(nameSeen(promise, usual, slow, { ...usual, digest: "look" }).tag).toBe("could not run");
});

test("a look that did not end proves only what it caught", () => {
  const seen = (id: string) =>
    nameSeen(promise, usual, whole, { ...cut, troubles: [broken(id), late] }).tag;

  expect(seen(promise)).toBe("caught");
  expect(seen("same-canvas")).toBe("could not run");
});

test("a run that did not end is no result", () => {
  expect(nameSeen(promise, usual, { ...cut, troubles: [] }).tag).toBe("could not run");
  expect(nameSeen(promise, usual, usual).tag).toBe("not seen");
});

test("blind.ts names only breaks that the simulator plays", async () => {
  expect(await findStrangers(join(import.meta.dirname, "../../.."))).toEqual([]);
});
