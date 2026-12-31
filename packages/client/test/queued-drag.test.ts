import {
  type ClientMessage,
  decodeClientMessage,
  decodeServerMessage,
} from "@sanguine.build/proto/v1";
import { expect, onTestFinished, test } from "vite-plus/test";

import {
  becomes,
  openWorld,
  passesUntil,
  restore,
  settle,
  type World,
} from "../../room/test/harness.ts";
import { drawingOn } from "../src/drawing/open.ts";
import { closedTabsOf, newWires } from "./harness.ts";

const inkAt = (x: number) => JSON.stringify({ x, y: 0, color: "red", width: 2, d: "M0 0L3 4" });
const right = (x: number) => ({ x, y: 0 });

async function visitor(here: World, id: string) {
  const said: Array<ClientMessage["kind"]> = [];
  const found: Array<() => void> = [];
  const hooks = { restored: () => {} };
  let connections = 0;

  const drawing = await drawingOn(
    {
      ...newWires().tab,
      clock: here.clock,
      closedTabs: closedTabsOf({ records: new Map(), locks: new Set() }),
      connect: ({ opened, received, closed }) => {
        const seat = here.rooms.join("canvas", {
          sender: { id },
          send: (bytes) => {
            const message = decodeServerMessage(bytes);

            expect.assert(message.ok);

            const { kind } = message.value;

            queueMicrotask(() => {
              if (kind.case === "found") {
                found.push(() => received(bytes));
              } else {
                received(bytes);
              }

              if (kind.case === "welcome" && kind.value.historyId === "restored") {
                hooks.restored();
              }
            });
          },
          close: () => {
            queueMicrotask(closed);
          },
        });

        connections += 1;
        queueMicrotask(opened);

        return {
          send: (bytes) => {
            const message = decodeClientMessage(bytes);

            expect.assert(message.ok);
            said.push(message.value.kind);
            seat.receive(bytes);
          },
          close: seat.leave,
        };
      },
    },
    { onChange: () => {} },
  );

  onTestFinished(drawing.close);
  await becomes(() => drawing.state().isSaved, true);

  return { drawing, said, found, hooks, connections: () => connections };
}

async function rounds({ clock }: World): Promise<void> {
  for (let round = 0; round < 3; round += 1) {
    await settle();
    clock.pass(60);
  }

  await settle();
}

async function withQueue() {
  const here = openWorld();
  const added: Array<string> = [];
  const ann = await visitor(here, "ann");
  const ben = await visitor(here, "ben");
  const { ids, saved } = ann.drawing.addAll([inkAt(0)]);
  const [id = expect.fail("no mark")] = ids;

  await saved;
  await becomes(() => ben.drawing.marks().map(({ ink }) => ink), [inkAt(0)]);
  ann.hooks.restored = () => {
    const late = ann.drawing.addAll([inkAt(40)]);

    added.push(...late.ids);
    void Promise.allSettled([late.saved]);
  };

  restore(here, 1);
  await passesUntil(here, () => ann.connections() === 2 && ben.connections() === 2);
  await becomes(() => [ann, ben].map(({ drawing }) => drawing.state().why), [null, null]);
  await becomes(() => ann.found.length, 1);

  const [fresh = expect.fail("no new mark")] = added;

  void Promise.allSettled([
    ann.drawing.saveAll([
      { id: fresh, ink: inkAt(41) },
      { id, ink: inkAt(1) },
    ]),
  ]);

  return { here, ann, ben, id };
}

test.each([
  ["drop", "saved"],
  ["drop", "refused"],
  ["change before any drag", "saved"],
] as const)(
  "others still see the drag after a queued edit gets an answer: %s, %s",
  async (what, answer) => {
    const { here, ann, ben, id } = await withQueue();

    const view = () => [
      ben.drawing.marks().find((mark) => mark.id === id)?.ink,
      ben.drawing.drags().get(id)?.x,
    ];

    const places = () =>
      ann.said.flatMap((kind) =>
        kind.case === "drag" && kind.value.fields.length > 0 ? [kind.value.nextEdit] : [],
      );

    const edits = () =>
      ann.said.flatMap((kind) => (kind.case === "edit" ? [kind.value.number] : []));

    if (what === "drop") {
      ann.drawing.showDrag([id], right(12));
      await becomes(view, [inkAt(0), 12]);
    }

    const before = places().length;
    const ended = Promise.allSettled([ann.drawing.save(id, inkAt(12))]);

    if (what === "drop") {
      ann.drawing.showDrag([id], null);
    }

    ann.drawing.showDrag([id], right(5));
    await becomes(() => places().length, before + 1);

    if (answer === "saved") {
      await rounds(here);
    }

    const early = places().at(-1);
    const held = Promise.withResolvers<void>();

    onTestFinished(() => held.resolve());
    here.answer(async (batch, store) => {
      await held.promise;

      return answer === "saved" ? store(batch) : { tag: "failed", reason: "too_large" };
    });
    expect(edits(), "the change still waits").toHaveLength(1);
    ann.found.forEach((pass) => pass());
    await becomes(() => here.batches.length, 2);
    expect(edits().at(-1), "the held place left before this edit had its number").toBe(early);
    await rounds(here);
    held.resolve();

    const [{ status }] = await ended;

    expect(status).toBe(answer === "saved" ? "fulfilled" : "rejected");
    await rounds(here);
    expect(view(), "the hand still holds the mark").toEqual([
      inkAt(answer === "saved" ? 12 : 0),
      5,
    ]);
  },
);
