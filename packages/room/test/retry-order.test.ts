import { decodeClientMessage, RefusalReason, type Edit } from "@sanguine.build/proto/v1";
import { expect, onTestFinished, test } from "vite-plus/test";

import type { Kept } from "../../client/src/client.ts";
import { openOn } from "../../client/src/inside.ts";
import { newDevice, newWires } from "../../client/test/harness.ts";
import { Plan, place, Task } from "../../client/test/plan.ts";
import { create, edit, set } from "../../core/test/words.ts";
import { hears, joined, named, openWorld, settle } from "./harness.ts";

test("an edit refused for a missing node is saved under its own edit id once the node is there", async () => {
  const here = openWorld();
  const ann = await joined(here, "A");
  const change = named(edit("A1/x", "ann", [set("card", "x", 7)]).edit);

  ann.say({ case: "edit", value: change });
  await hears(ann, "A1 refused objectMissing");
  ann.edit(edit("A2/x", "ann", [create("card")]));
  await hears(ann, "A2 saved");
  ann.say({ case: "edit", value: { ...change, number: 3 } });
  await hears(ann, "A3 saved");
});

const idOf = (edit: Edit) => Buffer.from(edit.random).toString("hex");

test("two explicit retries save the missing task and its change once for a fresh reader", async () => {
  const here = openWorld();
  here.clients.set("A", "ann");

  const add = named(
    edit("A1/x", "ann", [create("two", { ...place, title: "two", week: 2 }, "task")]).edit,
  );

  const change = named(edit("A2/x", "ann", [set("two", "week", 7)]).edit);

  const kept: Kept = {
    ...{ person: "ann", clientId: "A", historyId: "history", nextNumber: 3, edits: [] },
    unseen: [
      {
        edit: change,
        historyId: "history",
        how: { state: "refused", reason: RefusalReason.objectMissing },
      },
      {
        edit: add,
        historyId: "history",
        how: { state: "refused", reason: RefusalReason.canvasFull },
      },
    ],
  };

  const sent: Array<Edit> = [];

  async function arrive(id: string, earlier?: Kept) {
    const { tab } = newWires(newDevice(earlier));

    const canvas = await openOn(Plan, "canvas", {
      ...tab,
      clock: here.clock,
      connect: ({ opened, received, closed }) => {
        const seat = here.rooms.join("canvas", {
          sender: { id },
          send: (bytes) => queueMicrotask(() => received(bytes)),
          close: () => queueMicrotask(closed),
        });

        queueMicrotask(opened);

        return {
          close: seat.leave,
          send(bytes) {
            const packet = decodeClientMessage(bytes);

            if (packet.ok && packet.value.kind.case === "edit") {
              sent.push(packet.value.kind.value);
            }

            seat.receive(bytes);
          },
        };
      },
    });

    onTestFinished(() => canvas[Symbol.asyncDispose]());
    await canvas.loaded;

    return canvas;
  }

  const ann = await arrive("ann", kept);
  expect(
    ann.unsaved().map(({ id }) => id),
    "the missing task comes first",
  ).toEqual([idOf(add), idOf(change)]);
  expect(await ann.sendAgain(idOf(change))).toMatchObject({ status: "refused", code: "missing" });
  expect(sent).toEqual([]);
  expect(await ann.sendAgain(idOf(add))).toMatchObject({ status: "saved" });
  await settle();
  expect(sent).toEqual([{ ...add, number: 3 }]);
  expect(ann.unsaved()).toMatchObject([{ id: idOf(change), canSendAgain: true }]);
  expect(await ann.sendAgain(idOf(change))).toMatchObject({ status: "saved" });
  expect(ann.unsaved()).toEqual([]);
  const ben = await arrive("ben");
  expect(ben.list(Task)).toMatchObject([{ id: "two", week: 7 }]);
  expect(sent).toEqual([
    { ...add, number: 3 },
    { ...change, number: 4 },
  ]);
});
