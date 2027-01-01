import { decodeClientMessage, type Edit } from "@sanguine.build/proto/v1";
import { defineCanvas, defineNode, field, type NodeId } from "@sanguine.build/core/define";
import { expect, onTestFinished, test } from "vite-plus/test";

import { becomes, openWorld, settle, type World } from "../../room/test/harness.ts";
import { type LiveCanvas, openOn, startRun } from "../src/inside.ts";
import { newWires } from "./harness.ts";

const Table = defineNode("table", {
  fields: { name: field.string() },
  size: { width: 160, height: 120 },
});

const Guest = defineNode("guest", {
  fields: { name: field.string() },
  size: { width: 90, height: 60 },
});

const Seating = defineCanvas("seating", { nodes: [Table, Guest] });

const isNodeId = (id: string): id is NodeId => id !== "";
const idOf = (id: string): NodeId => (isNodeId(id) ? id : expect.fail("an empty node id"));

type Wire = {
  online: boolean;
  up: Array<Uint8Array>;
  down: Array<Uint8Array>;
};

type Seat = {
  readonly canvas: LiveCanvas<typeof Seating>;
  readonly wire: Wire;
  readonly offline: () => void;
  readonly online: () => void;
};

async function seat(
  here: World,
  id: string,
  sender: { readonly id: string; readonly agent?: { readonly personId: string } } = { id },
): Promise<Seat> {
  const { tab, problems } = newWires();
  const wire: Wire = { online: true, up: [], down: [] };
  let send: ((bytes: Uint8Array) => void) | undefined;
  let deliver: ((bytes: Uint8Array) => void) | undefined;

  const canvas = await openOn(Seating, "seating", {
    ...tab,
    clock: here.clock,
    connect: ({ opened, received, closed }) => {
      const room = here.rooms.join("seating", {
        sender,
        send: (bytes) => {
          if (!wire.online) {
            wire.down.push(bytes.slice());

            return;
          }

          queueMicrotask(() => received(bytes));
        },
        close: () => queueMicrotask(closed),
      });

      send = room.receive;
      deliver = received;
      queueMicrotask(opened);

      return {
        send: (bytes) => {
          if (!wire.online) {
            wire.up.push(bytes.slice());

            return;
          }

          room.receive(bytes);
        },
        close: room.leave,
      };
    },
  });

  onTestFinished(() => canvas[Symbol.asyncDispose]());
  await canvas.loaded;
  expect(problems).toEqual([]);

  return {
    canvas,
    wire,
    offline: () => {
      wire.online = false;
    },
    online: () => {
      wire.online = true;

      const down = wire.down.splice(0);
      const up = wire.up.splice(0);

      for (const bytes of down) {
        queueMicrotask(() => deliver?.(bytes));
      }

      for (const bytes of up) {
        send?.(bytes);
      }
    },
  };
}

const editsIn = (wire: Wire): Array<Edit> =>
  wire.up.flatMap((bytes) => {
    const message = decodeClientMessage(bytes);

    return message.ok && message.value.kind.case === "edit" ? [message.value.kind.value] : [];
  });

const sentEdit = async (wire: Wire, count = 1): Promise<void> => {
  await becomes(() => editsIn(wire).length, count);
};

async function setup(here: World) {
  const ann = await seat(here, "ann");

  await ann.canvas.edit(Table.create({ name: "T1" }, { x: 100, y: 80 }));
  await becomes(() => ann.canvas.list(Table).length, 1);
  const t1 = ann.canvas.list(Table)[0] ?? expect.fail("no table");

  await ann.canvas.edit(Guest.create({ name: "Ada" }, { parent: t1.id, x: 124, y: 96 }));
  await becomes(() => ann.canvas.list(Guest).length, 1);
  const ada = ann.canvas.list(Guest)[0] ?? expect.fail("no guest");

  return { ann, t1, ada };
}

test.each(["table first", "guest first"] as const)(
  "one edit moves table and guest by 80 in canvas pixels (%s)",
  async (order) => {
    const here = openWorld();
    const { ann, t1, ada } = await setup(here);

    const table = Table.move(t1, { x: 180, y: 160 });
    const guest = Guest.move(ada, { x: 204, y: 176 });
    const changes = order === "table first" ? [table, guest] : [guest, table];

    expect(await ann.canvas.edit(changes)).toMatchObject({ status: "saved" });
    await becomes(() => ann.canvas.get(Table, t1.id)?.x, 180);
    await becomes(() => ann.canvas.get(Guest, ada.id)?.x, 204);

    expect(ann.canvas.get(Table, t1.id)).toMatchObject({ x: 180, y: 160, parent: null });
    expect(ann.canvas.get(Guest, ada.id)).toMatchObject({
      x: 204,
      y: 176,
      parent: t1.id,
    });
  },
);

test("a move with only x keeps the other part relative to the moved table", async () => {
  const here = openWorld();
  const { ann, t1, ada } = await setup(here);

  await ann.canvas.edit(Table.move(t1, { x: 200, y: 120 }));
  await becomes(() => ann.canvas.get(Guest, ada.id)?.x, 224);
  await becomes(() => ann.canvas.get(Guest, ada.id)?.y, 136);

  expect(await ann.canvas.edit(Guest.move(ada, { x: 300 }))).toMatchObject({ status: "saved" });
  await becomes(() => ann.canvas.get(Guest, ada.id)?.x, 300);

  expect(ann.canvas.get(Guest, ada.id)).toMatchObject({
    x: 300,
    y: 136,
    parent: t1.id,
  });
});

test("changing only the parent keeps the screen place", async () => {
  const here = openWorld();
  const { ann, t1, ada } = await setup(here);

  await ann.canvas.edit(Table.create({ name: "T2" }, { x: 300, y: 200 }));
  await becomes(() => ann.canvas.list(Table).length, 2);
  const t2 = ann.canvas.list(Table).find(({ name }) => name === "T2") ?? expect.fail("no T2");

  expect(await ann.canvas.edit(Guest.move(ada, { parent: null }))).toMatchObject({
    status: "saved",
  });
  await becomes(() => ann.canvas.get(Guest, ada.id)?.parent, null);
  expect(ann.canvas.get(Guest, ada.id)).toMatchObject({ x: 124, y: 96, parent: null });

  const top = ann.canvas.get(Guest, ada.id) ?? expect.fail("no guest");

  expect(await ann.canvas.edit(Guest.move(top, { parent: t2.id }))).toMatchObject({
    status: "saved",
  });
  await becomes(() => ann.canvas.get(Guest, ada.id)?.parent, t2.id);
  expect(ann.canvas.get(Guest, ada.id)).toMatchObject({
    x: 124,
    y: 96,
    parent: t2.id,
  });
  expect(t1.id).not.toBe(t2.id);
});

test("a refused edit lists where it would put a table and its guest on the canvas", async () => {
  const { ann, t1, ada } = await setup(openWorld());

  const edit = ann.canvas.edit([
    Table.move(t1, { x: 180, y: 160 }),
    Guest.move(ada, { x: 204, y: 176 }),
    Guest.create({ name: "Lost" }, { parent: idOf("missing"), x: 10, y: 20 }),
  ]);

  expect(await edit).toMatchObject({ status: "refused" });
  expect(ann.canvas.unsaved()[0]?.work).toMatchObject({
    changes: [
      { node: t1.id, fields: { x: 180, y: 160 } },
      { node: ada.id, fields: { x: 204, y: 176 } },
      { fields: { x: 10, y: 20 } },
    ],
  });
});

test("two people offline move table and guest and meet at the table's new place", async () => {
  const here = openWorld();
  const ann = await seat(here, "ann");
  const ben = await seat(here, "ben");

  await ann.canvas.edit(Table.create({ name: "T1" }, { x: 100, y: 80 }));
  await becomes(() => ann.canvas.list(Table).length, 1);
  const t1 = ann.canvas.list(Table)[0] ?? expect.fail("no table");
  await ann.canvas.edit(Guest.create({ name: "Ada" }, { parent: t1.id, x: 124, y: 96 }));
  await becomes(() => ben.canvas.list(Guest)[0]?.x, 124);
  await becomes(() => ben.canvas.list(Table)[0]?.x, 100);

  const ada = ben.canvas.list(Guest)[0] ?? expect.fail("no guest");

  ann.offline();
  ben.offline();

  const moveTable = ann.canvas.edit(Table.move(t1, { x: 180, y: 80 }));
  const moveGuest = ben.canvas.edit(Guest.move(ada, { x: 134, y: 96 }));

  await Promise.all([sentEdit(ann.wire), sentEdit(ben.wire)]);

  ann.online();
  ben.online();

  expect(await moveTable).toMatchObject({ status: "saved" });
  expect(await moveGuest).toMatchObject({ status: "saved" });

  const view = (canvas: LiveCanvas<typeof Seating>) => ({
    table: canvas.get(Table, t1.id),
    guest: canvas.get(Guest, ada.id),
  });

  await becomes(() => view(ann.canvas).guest?.x, 214);
  await becomes(() => view(ben.canvas).guest?.x, 214);
  expect(view(ann.canvas)).toEqual(view(ben.canvas));
  expect(view(ann.canvas)).toMatchObject({
    table: { x: 180, y: 80, parent: null },
    guest: { x: 214, y: 96, parent: t1.id },
  });

  const cam = await seat(here, "cam");
  await becomes(() => view(cam.canvas).guest?.x, 214);
  expect(view(cam.canvas)).toEqual(view(ann.canvas));
});

test("a moved table gives new values to every guest inside it, and only those", async () => {
  const here = openWorld();
  const ann = await seat(here, "ann");

  await ann.canvas.edit(Table.create({ name: "T1" }, { x: 100, y: 80 }));
  await becomes(() => ann.canvas.list(Table).length, 1);
  const t1 = ann.canvas.list(Table)[0] ?? expect.fail("no T1");
  await ann.canvas.edit(Table.create({ name: "T2" }, { x: 500, y: 300 }));
  await becomes(() => ann.canvas.list(Table).length, 2);
  const t2 = ann.canvas.list(Table).find(({ name }) => name === "T2") ?? expect.fail("no T2");

  await ann.canvas.edit(Guest.create({ name: "A" }, { parent: t1.id, x: 124, y: 96 }));
  await becomes(() => ann.canvas.list(Guest).length, 1);
  const a = ann.canvas.list(Guest).find(({ name }) => name === "A") ?? expect.fail("no A");
  await ann.canvas.edit(Guest.create({ name: "B" }, { parent: a.id, x: 130, y: 100 }));
  await becomes(() => ann.canvas.list(Guest).length, 2);
  const b = ann.canvas.list(Guest).find(({ name }) => name === "B") ?? expect.fail("no B");
  await ann.canvas.edit(Guest.create({ name: "C" }, { parent: b.id, x: 132, y: 102 }));
  await becomes(() => ann.canvas.list(Guest).length, 3);
  const c = ann.canvas.list(Guest).find(({ name }) => name === "C") ?? expect.fail("no C");
  await ann.canvas.edit(Guest.create({ name: "O" }, { parent: t2.id, x: 510, y: 310 }));
  await becomes(() => ann.canvas.list(Guest).length, 4);
  const o = ann.canvas.list(Guest).find(({ name }) => name === "O") ?? expect.fail("no O");

  const before = {
    a: ann.canvas.get(Guest, a.id) ?? expect.fail("no A"),
    b: ann.canvas.get(Guest, b.id) ?? expect.fail("no B"),
    c: ann.canvas.get(Guest, c.id) ?? expect.fail("no C"),
    o: ann.canvas.get(Guest, o.id) ?? expect.fail("no O"),
    t2: ann.canvas.get(Table, t2.id) ?? expect.fail("no T2"),
  };

  await ann.canvas.edit(Table.move(t1, { x: 180, y: 80 }));
  await becomes(() => ann.canvas.get(Guest, a.id)?.x, 204);

  expect(ann.canvas.get(Guest, a.id)).toMatchObject({ x: 204, y: 96, parent: t1.id });
  expect(ann.canvas.get(Guest, b.id)).toMatchObject({ x: 210, y: 100, parent: a.id });
  expect(ann.canvas.get(Guest, c.id)).toMatchObject({ x: 212, y: 102, parent: b.id });
  expect(ann.canvas.get(Guest, o.id)).toMatchObject({ x: 510, y: 310, parent: t2.id });
  expect(ann.canvas.get(Guest, o.id)).toBe(before.o);
  expect(ann.canvas.get(Table, t2.id)).toBe(before.t2);
  expect(ann.canvas.get(Guest, a.id)).not.toBe(before.a);
  expect(ann.canvas.get(Guest, b.id)).not.toBe(before.b);
  expect(ann.canvas.get(Guest, c.id)).not.toBe(before.c);
});

test("a missing parent, a loop, a deleted parent and children each say one thing", async () => {
  const here = openWorld();
  const { ann, t1, ada } = await setup(here);

  expect(await ann.canvas.edit(Table.remove(t1))).toMatchObject({
    status: "refused",
    message: "This node still has children, so it cannot be removed.",
    next: "Remove its children first. Then make a new change.",
  });

  expect(
    await ann.canvas.edit(
      Guest.create({ name: "Lost" }, { parent: idOf("missing"), x: 10, y: 20 }),
    ),
  ).toMatchObject({
    status: "refused",
    message: "The parent of this node is not on the canvas.",
    next: "Drop this change.",
  });

  expect(await ann.canvas.edit(Guest.move(ada, { parent: ada.id }))).toMatchObject({
    status: "refused",
    message: "This move would put a node inside itself.",
    next: "Drop this change.",
  });

  await ann.canvas.edit(Table.create({ name: "T2" }, { x: 400, y: 300 }));
  await becomes(() => ann.canvas.list(Table).length, 2);
  const t2 = ann.canvas.list(Table).find(({ name }) => name === "T2") ?? expect.fail("no T2");

  expect(
    await ann.canvas.edit([
      Table.remove(t2),
      Guest.create({ name: "Late" }, { parent: t2.id, x: 10, y: 20 }),
    ]),
  ).toMatchObject({
    status: "refused",
    message: "The parent of this node was removed.",
    next: "Drop this change.",
  });
});

test("undo brings a guest back to its moved table, and kept gone values are canvas pixels", async () => {
  const here = openWorld();
  const { ann, t1, ada } = await setup(here);

  const bot = await seat(here, "planner", { id: "planner", agent: { personId: "ann" } });

  const first = await startRun(bot.canvas, { name: "Move guest out" });
  const seenAda = first.canvas.get(Guest, ada.id) ?? expect.fail("no guest");

  expect(await first.canvas.edit(Guest.move(seenAda, { parent: null, x: 5, y: 6 }))).toMatchObject({
    status: "saved",
  });
  await first.end("finished");
  await ann.canvas.edit(Table.move(t1, { x: 200, y: 120 }));
  await becomes(() => ann.canvas.get(Table, t1.id)?.x, 200);
  await settles();
  expect(await ann.canvas.undo(first.number)).toMatchObject({ status: "saved" });
  await becomes(() => ann.canvas.get(Guest, ada.id)?.parent, t1.id);

  expect(ann.canvas.get(Guest, ada.id)).toMatchObject({
    x: 224,
    y: 136,
    parent: t1.id,
  });

  const second = await startRun(bot.canvas, { name: "Rename guest" });
  const seenAgain = second.canvas.get(Guest, ada.id) ?? expect.fail("no guest");

  expect(await second.canvas.edit(Guest.update(seenAgain, { name: "Ada L." }))).toMatchObject({
    status: "saved",
  });
  await second.end("finished");
  await ann.canvas.edit(Table.move(t1, { x: 300, y: 220 }));
  await becomes(() => ann.canvas.get(Table, t1.id)?.x, 300);
  await settles();
  expect(
    await ann.canvas.edit(Guest.remove(ann.canvas.get(Guest, ada.id) ?? expect.fail("no guest"))),
  ).toMatchObject({
    status: "saved",
  });
  await becomes(() => ann.canvas.get(Guest, ada.id), undefined);
  await settles();
  expect(await ann.canvas.undo(second.number)).toMatchObject({ status: "saved" });
  await becomes(
    () => ann.canvas.runs().find(({ number }) => number === second.number)?.state.case,
    "undone",
  );

  const state = ann.canvas.runs().find(({ number }) => number === second.number)?.state;
  const kept = state?.case === "undone" ? state.kept : [];
  const gone = kept.find((part) => part.node === ada.id && part.gone !== undefined)?.gone;

  expect(gone).toMatchObject({
    id: ada.id,
    parent: t1.id,
    x: 324,
    y: 236,
  });
  expect(kept.some((part) => part.node === ada.id && part.what === "node")).toBe(true);
});

const settles = async (): Promise<void> => {
  await settle();
  await settle();
};
