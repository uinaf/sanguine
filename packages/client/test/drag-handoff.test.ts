import { expect, onTestFinished, test } from "vite-plus/test";

import { edit, set } from "../../core/test/words.ts";
import {
  becomes,
  joined,
  openWorld,
  settle,
  type Tab,
  type World,
} from "../../room/test/harness.ts";
import { drawingOn, type OpenDrawing } from "../src/drawing/open.ts";
import { closedTabsOf, newWires } from "./harness.ts";

const inkAt = (x: number) => JSON.stringify({ x, y: 0, color: "red", width: 2, d: "M0 0L3 4" });

async function observer(here: World): Promise<OpenDrawing> {
  const { tab } = newWires();

  const drawing = await drawingOn(
    {
      ...tab,
      clock: here.clock,
      closedTabs: closedTabsOf({ records: new Map(), locks: new Set() }),
      connect: ({ opened, received, closed }) => {
        const seat = here.rooms.join("canvas", {
          sender: { id: "ben" },
          send: (bytes) => {
            queueMicrotask(() => {
              received(bytes);
            });
          },
          close: () => {
            queueMicrotask(closed);
          },
        });

        queueMicrotask(opened);

        return { send: seat.receive, close: seat.leave };
      },
    },
    { onChange: () => {} },
  );

  onTestFinished(drawing.close);
  await becomes(() => drawing.state().isSaved, true);

  return drawing;
}

const whole = (name: string, value: number) =>
  ({ name, value: { kind: { case: "whole", value } } }) as const;

function place(tab: Tab, objectId: string, x: number, nextEdit: number): void {
  tab.say({
    case: "drag",
    value: { objectId, fields: [whole("dx", x * 64), whole("dy", 0)], nextEdit },
  });
}

async function round({ clock }: World): Promise<void> {
  await settle();
  clock.pass(60);
  await settle();
}

async function takenAgain(
  answer: "saved" | "refused",
  { isSecondSeen, resends }: { isSecondSeen: boolean; resends: boolean },
) {
  const here = openWorld();
  const drawing = await observer(here);
  const { ids, saved } = drawing.addAll([inkAt(0)]);
  const [id = expect.fail("no mark")] = ids;

  await saved;

  const ann = await joined(here, "A");
  const view = () => [drawing.marks()[0]?.ink, drawing.drags().get(id)?.x];
  const held = Promise.withResolvers<void>();

  onTestFinished(() => held.resolve());
  here.answer(async (batch, store) => {
    await held.promise;

    return answer === "saved" ? store(batch) : { tag: "failed", reason: "too_large" };
  });

  place(ann, id, 12, 1);
  await becomes(view, [inkAt(0), 12]);
  place(ann, id, 5, 1);

  if (isSecondSeen) {
    await round(here);
    await becomes(view, [inkAt(0), 5]);
    await round(here);
  }

  ann.edit(edit("A1/x", "ann", [set(id, "ink", inkAt(12))]));

  if (resends) {
    place(ann, id, 5, 2);
  }

  await becomes(() => here.batches.length, 2);
  await round(here);

  const before = view();

  held.resolve();
  await becomes(() => ann.heard.some((line) => line.startsWith(`A1 ${answer}`)), true);
  await round(here);
  await round(here);

  return { before, after: view() };
}

test("control: an entry with the number of the held place ends it, so the drag vanishes", async () => {
  expect(await takenAgain("saved", { isSecondSeen: true, resends: false })).toEqual({
    before: [inkAt(0), 5],
    after: [inkAt(12), undefined],
  });
});

test("a held place that is said again behind the edit stays after the first drop is saved", async () => {
  expect(await takenAgain("saved", { isSecondSeen: true, resends: true })).toEqual({
    before: [inkAt(0), 5],
    after: [inkAt(12), 5],
  });
});

test("control: an edit takes out a held place that waits, and a refusal leaves the place of the first drag", async () => {
  expect(await takenAgain("refused", { isSecondSeen: false, resends: false })).toEqual({
    before: [inkAt(0), 12],
    after: [inkAt(0), 12],
  });
});

test("a held place that is said again behind the edit is the one that stays after a refusal", async () => {
  expect((await takenAgain("refused", { isSecondSeen: false, resends: true })).after).toEqual([
    inkAt(0),
    5,
  ]);
});
