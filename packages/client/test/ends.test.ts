import { type Edit, RefusalReason } from "@sanguine.build/proto/v1";
import { expect, test } from "vite-plus/test";

import { settle } from "../../room/test/harness.ts";
import type { Item } from "../src/client.ts";
import { readEnd } from "../src/ends.ts";
import { answer, clientOn, keyFor, sees, type Line, welcome } from "./harness.ts";
import { livePlan, Task, task } from "./plan.ts";

const item = (reason: number): Item => ({
  key: keyFor("A/1"),
  work: { kind: "changes", changes: [] },
  state: "refused",
  reason,
  isFromBefore: false,
});

const sentTo = ({ said }: Line): Array<Edit> =>
  said.flatMap(({ kind }) => (kind.case === "edit" ? [kind.value] : []));

const permanent: ReadonlyArray<readonly [string, number, string]> = [
  ["unspecified", RefusalReason.unspecified, "other"],
  ["noChanges", RefusalReason.noChanges, "invalid"],
  ["objectDeleted", RefusalReason.objectDeleted, "missing"],
  ["objectExists", RefusalReason.objectExists, "other"],
  ["objectMissing", RefusalReason.objectMissing, "missing"],
  ["fieldTwice", RefusalReason.fieldTwice, "invalid"],
  ["objectTooLarge", RefusalReason.objectTooLarge, "too_large"],
  ["editTooLarge", RefusalReason.editTooLarge, "too_large"],
  ["tooLarge", RefusalReason.tooLarge, "too_large"],
  ["trapped", RefusalReason.trapped, "crashed"],
  ["unknownKind", RefusalReason.unknownKind, "other"],
  ["runEnded", RefusalReason.runEnded, "other"],
  ["runMissing", RefusalReason.runMissing, "missing"],
  ["fieldsOnly", RefusalReason.fieldsOnly, "other"],
  ["changed", RefusalReason.changed, "changed"],
  ["held", RefusalReason.held, "held"],
  ["otherContent", RefusalReason.otherContent, "other"],
  ["placeAboveHead", RefusalReason.placeAboveHead, "other"],
  ["startNeedsNewPass", RefusalReason.startNeedsNewPass, "not_allowed"],
  ["moved", RefusalReason.moved, "changed"],
  ["parentDeleted", RefusalReason.parentDeleted, "missing"],
  ["parentMissing", RefusalReason.parentMissing, "missing"],
  ["wouldLoop", RefusalReason.wouldLoop, "other"],
  ["tooDeep", RefusalReason.tooDeep, "other"],
  ["hasChildren", RefusalReason.hasChildren, "other"],
  ["a reason from a newer server", 29, "other"],
];

test.each(permanent)(
  "a known permanent refusal is not offered for retry: %s",
  (_, reason, code) => {
    expect(readEnd(item(reason))).toMatchObject({
      status: "refused",
      code,
      canSendAgain: false,
    });
  },
);

const retry: ReadonlyArray<readonly [string, number, string]> = [
  ["canvasFull", RefusalReason.canvasFull, "canvas_full"],
  ["notAllowed", RefusalReason.notAllowed, "not_allowed"],
  ["unavailable", RefusalReason.unavailable, "unavailable"],
];

test.each(retry)(
  "a temporary refusal stays on the list and may send again: %s",
  (_, reason, code) => {
    expect(readEnd(item(reason))).toMatchObject({
      status: "refused",
      code,
      canSendAgain: true,
    });
  },
);

test("a reused number goes out again under a new client id, without reaching the retry list", async () => {
  const plan = await livePlan(task("one"));

  const answered = plan.canvas.edit(
    Task.update(plan.canvas.list(Task)[0] ?? expect.fail(), { week: 4 }),
  );

  await sees(() => sentTo(plan.server).length, 1);
  plan.server.tell(answer(1, { case: "refused", value: { reason: RefusalReason.numberReused } }));

  const next = await plan.line(1);

  expect(clientOn(next)).toBe("");
  next.tell(welcome(1, "Z"));
  await sees(() => sentTo(next).length, 1);
  expect(sentTo(next)).toMatchObject([{ clientId: "Z", number: 1 }]);
  expect(plan.canvas.unsaved()).toEqual([]);
  next.tell({
    case: "answer",
    value: {
      clientId: "Z",
      editNumber: 1,
      outcome: { case: "saved", value: { position: 2 } },
    },
  });
  expect(await answered).toMatchObject({ status: "saved" });
});

test("a permanent refusal on the list is refused again and sends nothing", async () => {
  const plan = await livePlan(task("one"));

  const extended = new Set<number>([
    RefusalReason.unknownKind,
    RefusalReason.placeAboveHead,
    RefusalReason.moved,
    RefusalReason.parentDeleted,
    RefusalReason.parentMissing,
    RefusalReason.wouldLoop,
    RefusalReason.tooDeep,
    RefusalReason.hasChildren,
  ]);

  const reasons = permanent.flatMap(([, reason]) => (extended.has(reason) ? [reason] : []));

  for (const [at, reason] of reasons.entries()) {
    const number = at + 1;

    const answered = plan.canvas.edit(
      Task.update(plan.canvas.list(Task)[0] ?? expect.fail(), { week: 4 }),
    );

    await sees(() => sentTo(plan.server).length, number);
    plan.server.tell(answer(number, { case: "refused", value: { reason } }));

    expect(await answered).toMatchObject({ status: "refused", code: expect.any(String) });
    const listed = plan.canvas.unsaved().find(({ id }) => id === keyFor(`A/${number}`));

    expect(listed).toMatchObject({ canSendAgain: false });
    expect(await plan.canvas.sendAgain(keyFor(`A/${number}`))).toMatchObject({
      status: "refused",
      code: expect.any(String),
    });
    await settle();
    expect(sentTo(plan.server)).toHaveLength(number);
    await plan.canvas.drop(keyFor(`A/${number}`));
  }
});

test("an undo refused because the run changed more than fields says that it moved too", () => {
  const end = readEnd({
    key: keyFor("A/1"),
    work: { kind: "undo", target: 2 },
    state: "refused",
    reason: RefusalReason.fieldsOnly,
    isFromBefore: false,
  });

  expect(end).toMatchObject({
    status: "refused",
    code: "other",
    canSendAgain: false,
    message: "This run made, moved or removed nodes, and an undo puts back only changed fields.",
    next: "Put it back by hand.",
  });
});
