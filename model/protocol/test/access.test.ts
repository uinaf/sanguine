import type { Entry } from "@sanguine.build/proto/v1";
import { expect, test } from "vite-plus/test";
import { ended, started, undone } from "../../../packages/core/test/words.ts";
import { checkGroup, decideGroup, emptyAccess, followAccess } from "../removal/access.ts";

const end = (endsRuns: boolean, id: number, personId = "ben"): Entry => ({
  format: 5,
  writers: [],
  savedAt: 1000,
  kind: {
    case: "accessEnded",
    value: { personId, endsRuns, requestId: new Uint8Array(16).fill(id), by: "operator" },
  },
});

const ann = { sender: { id: "ann" }, position: 0 };
const bot = { id: "bot", agent: { personId: "ben" } };

test("one older pass stops the group before lookup but leaves a saved answer recoverable", () => {
  const before = followAccess(emptyAccess, started("B1/a", "bot 1/ben"));
  const reduced = followAccess(before, end(false, 1));
  const saved = { sender: bot, position: 2, edit: "B1/a" };
  const fresh = { ...ann, edit: "A1/b" };
  const old = { sender: { id: "ben" }, position: 1, edit: "C1/c" };
  const lookedUp: Array<string> = [];

  const savedAt = (edit: string) => {
    lookedUp.push(edit);

    return edit === "B1/a" ? 1 : undefined;
  };

  for (const group of [
    [saved, fresh, old],
    [old, fresh, saved],
    [fresh, { ...saved, position: 1 }],
  ]) {
    expect(decideGroup(reduced, group, savedAt)).toEqual({
      result: "access_ended",
      answers: [],
      toStore: [],
    });
    expect(lookedUp).toEqual([]);
  }

  expect(savedAt(saved.edit)).toBe(1);
  expect(decideGroup(reduced, [saved, fresh, { ...old, position: 2 }], savedAt)).toEqual({
    result: "decide",
    answers: [{ edit: "B1/a", position: 1 }],
    toStore: ["A1/b", "C1/c"],
  });
});

test("one removal ends only Ben's runs and rejects a whole group with one older pass", () => {
  const before = [
    started("B1/a", "bot 1/ben"),
    started("C1/b", "cat 2/ben"),
    started("A1/c", "bot 3/ann"),
  ].reduce(followAccess, emptyAccess);

  const removed = followAccess(before, end(true, 1));
  expect([...before.openRuns]).toEqual([
    [1, "ben"],
    [2, "ben"],
    [3, "ann"],
  ]);
  expect([...removed.openRuns]).toEqual([[3, "ann"]]);
  expect([...removed.endedAt]).toEqual([["ben", 4]]);

  for (const sender of [{ id: "ben" }, bot]) {
    const old = { sender, position: 3 };
    expect(checkGroup(removed, [ann, old])).toBe("access_ended");
    expect(checkGroup(removed, [old, ann])).toBe("access_ended");
    expect(checkGroup(removed, [ann, { sender, position: 4 }])).toBe("decide");
  }
});

test("fewer permissions keep the new run open until a repeated removal", () => {
  const removed = followAccess(emptyAccess, end(true, 1));
  const next = followAccess(removed, started("B1/a", "bot 2/ben"));
  const reduced = followAccess(next, end(false, 2));
  expect([...reduced.endedAt]).toEqual([["ben", 3]]);
  expect([...reduced.openRuns]).toEqual([[2, "ben"]]);
  expect(checkGroup(reduced, [{ sender: bot, position: 2 }])).toBe("access_ended");
  expect(checkGroup(reduced, [{ sender: bot, position: 3 }])).toBe("decide");
  const repeated = followAccess(reduced, end(true, 1));
  expect([...repeated.openRuns]).toEqual([]);
  expect(checkGroup(repeated, [{ sender: bot, position: 3 }])).toBe("access_ended");
  expect(checkGroup(repeated, [{ sender: bot, position: 4 }])).toBe("decide");
});

test("following confirmed entries keeps each person's latest access end and only open runs", () => {
  const prefix = [
    started("B1/a", "bot 1/ben"),
    ended("B2/b", "bot 1/ben", 1),
    started("A1/c", "cat 3/ann"),
    undone("A2/d", "ann", 3),
    end(false, 1),
    end(true, 2, "ann"),
  ].reduce(followAccess, emptyAccess);

  expect([...prefix.openRuns]).toEqual([]);
  const after = followAccess(prefix, end(false, 3));
  expect([...after.endedAt]).toEqual([
    ["ben", 7],
    ["ann", 6],
  ]);
  expect(checkGroup(after, [{ ...ann, position: 5 }])).toBe("access_ended");
  expect(checkGroup(after, [{ ...ann, position: 6 }])).toBe("decide");
});

test("an end of access has no writer and an unknown entry cannot prove access", () => {
  expect(() => followAccess(emptyAccess, { ...end(true, 1), writers: [ann.sender] })).toThrow(
    "no writers",
  );
  expect(() => followAccess(emptyAccess, { ...end(true, 1), kind: { case: "unknown" } })).toThrow(
    "Cannot tell",
  );
});
