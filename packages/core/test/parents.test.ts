import type { CanvasObject, Change as SavedChange } from "@sanguine.build/proto/v1";
import { expect, test } from "vite-plus/test";

import {
  defineCanvas,
  defineNode,
  field,
  type NodeId,
  readNode,
  writeChanges,
} from "../src/define/define.ts";

const Table = defineNode("table", {
  fields: { name: field.string() },
  size: { width: 160, height: 120 },
});

const Guest = defineNode("guest", {
  fields: { name: field.string() },
  size: { width: 90, height: 60 },
});

const Plan = defineCanvas("plan", { nodes: [Table, Guest] });

const isNodeId = (id: string): id is NodeId => id !== "";
const idOf = (id: string): NodeId => (isNodeId(id) ? id : expect.fail("an empty node id"));

const saved = (written: ReturnType<typeof writeChanges>): Array<SavedChange> => {
  if (written.tag !== "changes") {
    expect.fail(written.message);
  }

  return written.changes;
};

const objectFrom = (change: SavedChange | undefined): CanvasObject => {
  if (change?.kind.case !== "create") {
    expect.fail("this is no create");
  }

  const { objectId: id, type, fields, place, point } = change.kind.value;

  return {
    ...{ id, type, place, placeWriter: 1, point, pointWriter: 1 },
    fields: fields.map((each) => ({ ...each, writer: 1 })),
  };
};

const tableAt = (x: number, y: number): CanvasObject => ({
  ...objectFrom(saved(writeChanges(Plan, [Table.create({ name: "T1" }, { x, y })], () => "t1"))[0]),
});

test("a create in a parent writes the parent and a relative point, and reads canvas pixels", () => {
  const table = tableAt(100, 80);
  const state = new Map<string, CanvasObject>([["t1", table]]);

  const guestChange = saved(
    writeChanges(
      Plan,
      [Guest.create({ name: "Ada" }, { parent: idOf(table.id), x: 124, y: 96 })],
      () => "g1",
      undefined,
      state,
    ),
  )[0];

  if (guestChange?.kind.case !== "create") {
    expect.fail("this is no create");
  }

  expect(guestChange.kind.value.place).toEqual({ parentId: "t1", order: Uint8Array.of(128) });
  expect(guestChange.kind.value.point).toEqual({ x: 24 * 64, y: 16 * 64 });

  const guest = objectFrom(guestChange);
  state.set("g1", guest);

  expect(readNode(Plan, guest, state)).toMatchObject({
    id: "g1",
    type: "guest",
    parent: "t1",
    x: 124,
    y: 96,
  });
});

test("one edit moves a table and its guest by 80 in either order", () => {
  const table = tableAt(100, 80);
  const state = new Map<string, CanvasObject>([["t1", table]]);

  const guest = objectFrom(
    saved(
      writeChanges(
        Plan,
        [Guest.create({ name: "Ada" }, { parent: idOf(table.id), x: 124, y: 96 })],
        () => "g1",
        undefined,
        state,
      ),
    )[0],
  );

  state.set("g1", guest);

  const tableNode = readNode(Plan, table, state);
  const guestNode = readNode(Plan, guest, state);

  if (tableNode?.type !== "table" || guestNode?.type !== "guest") {
    expect.fail("no nodes");
  }

  for (const changes of [
    [Table.move(tableNode, { x: 180, y: 160 }), Guest.move(guestNode, { x: 204, y: 176 })],
    [Guest.move(guestNode, { x: 204, y: 176 }), Table.move(tableNode, { x: 180, y: 160 })],
  ] as const) {
    const written = saved(writeChanges(Plan, changes, () => "new", undefined, state));

    expect(written).toHaveLength(2);
    expect(written.map((change) => change.kind.case)).toEqual(["setPoint", "setPoint"]);
    expect(
      written.map((change) =>
        change.kind.case === "setPoint"
          ? [change.kind.value.objectId, change.kind.value.point]
          : [],
      ),
    ).toEqual(
      expect.arrayContaining([
        ["t1", { x: 180 * 64, y: 160 * 64 }],
        ["g1", { x: 24 * 64, y: 16 * 64 }],
      ]),
    );
  }
});

test("a move with only x keeps the other part relative to the moved table", () => {
  const table = { ...tableAt(200, 120), point: { x: 200 * 64, y: 120 * 64 } };

  const guest: CanvasObject = {
    ...objectFrom(
      saved(
        writeChanges(
          Plan,
          [Guest.create({ name: "Ada" }, { parent: idOf("t1"), x: 124, y: 96 })],
          () => "g1",
          undefined,
          new Map([["t1", tableAt(100, 80)]]),
        ),
      )[0],
    ),
  };

  const state = new Map<string, CanvasObject>([
    ["t1", table],
    ["g1", guest],
  ]);

  const node = readNode(Plan, guest, state);

  if (node?.type !== "guest") {
    expect.fail("no guest");
  }

  const written = saved(
    writeChanges(Plan, [Guest.move(node, { x: 300 })], () => "new", undefined, state),
  );

  expect(written).toMatchObject([
    {
      kind: {
        case: "setPoint",
        value: { objectId: "g1", from: { parentId: "t1" }, point: { x: 100 * 64, y: 16 * 64 } },
      },
    },
  ]);
});

test("a move to another parent writes Move and keeps the screen place", () => {
  const table = tableAt(100, 80);
  const other = { ...tableAt(300, 200), id: "t2" };

  const guest = objectFrom(
    saved(
      writeChanges(
        Plan,
        [Guest.create({ name: "Ada" }, { parent: idOf(table.id), x: 124, y: 96 })],
        () => "g1",
        undefined,
        new Map([["t1", table]]),
      ),
    )[0],
  );

  const state = new Map<string, CanvasObject>([
    ["t1", table],
    ["t2", other],
    ["g1", guest],
  ]);

  const node = readNode(Plan, guest, state);

  if (node?.type !== "guest") {
    expect.fail("no guest");
  }

  const toTop = saved(
    writeChanges(Plan, [Guest.move(node, { parent: null })], () => "new", undefined, state),
  );

  expect(toTop).toMatchObject([
    {
      kind: {
        case: "move",
        value: {
          objectId: "g1",
          from: { parentId: "t1" },
          place: { parentId: "" },
          point: { x: 124 * 64, y: 96 * 64 },
        },
      },
    },
  ]);

  const topGuest: CanvasObject = {
    ...guest,
    place: { ...guest.place, parentId: "" },
    point: { x: 124 * 64, y: 96 * 64 },
  };

  const topState = new Map<string, CanvasObject>([
    ["t1", table],
    ["t2", other],
    ["g1", topGuest],
  ]);

  const topNode = readNode(Plan, topGuest, topState);

  if (topNode?.type !== "guest") {
    expect.fail("no guest");
  }

  const toOther = saved(
    writeChanges(
      Plan,
      [Guest.move(topNode, { parent: idOf(other.id) })],
      () => "new",
      undefined,
      topState,
    ),
  );

  expect(toOther).toMatchObject([
    {
      kind: {
        case: "move",
        value: {
          objectId: "g1",
          from: { parentId: "" },
          place: { parentId: "t2" },
          point: { x: (124 - 300) * 64, y: (96 - 200) * 64 },
        },
      },
    },
  ]);
});

const nodeAt = (id: string, parentId: string, x: number): CanvasObject => {
  const table = tableAt(x, 0);

  return { ...table, id, place: { ...table.place, parentId } };
};

const moveOf = (
  id: string,
  to: Parameters<typeof Table.move>[1],
  state: Map<string, CanvasObject>,
) => {
  const object = state.get(id);
  const node = object && readNode(Plan, object, state);

  return node?.type === "table" ? Table.move(node, to) : expect.fail(`no table ${id}`);
};

test("a guest that leaves a table stays in place while the same edit moves the table", () => {
  const state = new Map([
    ["t", nodeAt("t", "", 100)],
    ["g", nodeAt("g", "t", 10)],
  ]);

  const leave = moveOf("g", { parent: null }, state);
  const move = moveOf("t", { x: 200 }, state);

  for (const edit of [
    [leave, move],
    [move, leave],
  ]) {
    const changes = saved(writeChanges(Plan, edit, () => "new", undefined, state));
    const left = changes.find(({ kind }) => kind.case === "move");

    expect(left?.kind).toMatchObject({ value: { objectId: "g", point: { x: 110 * 64, y: 0 } } });
  }
});

test("a loop of parents is written, for the core to refuse, also with a node inside it", () => {
  const state = new Map(["a", "b", "c"].map((id, at) => [id, nodeAt(id, "", at * 10)]));

  const edit = [
    moveOf("a", { parent: idOf("b") }, state),
    moveOf("b", { parent: idOf("a") }, state),
    moveOf("c", { parent: idOf("a") }, state),
  ];

  const parents = saved(writeChanges(Plan, edit, () => "new", undefined, state)).map(({ kind }) =>
    kind.case === "move" ? kind.value.place?.parentId : undefined,
  );

  expect(parents).toEqual(["b", "a", "a"]);
});

test("a move with only x keeps the y of the given node on the canvas, and the saved y in a parent", () => {
  const before = new Map([
    ["top", nodeAt("top", "", 10)],
    ["t", nodeAt("t", "", 100)],
    ["in", nodeAt("in", "t", 10)],
  ]);

  const edit = ["top", "in"].map((id) => moveOf(id, { x: 300 }, before));

  const down = (id: string, parentId: string): CanvasObject => ({
    ...nodeAt(id, parentId, 10),
    point: { x: 10 * 64, y: 64 },
  });

  const now = new Map([...before, ["top", down("top", "")], ["in", down("in", "t")]]);

  expect(saved(writeChanges(Plan, edit, () => "new", undefined, now))).toMatchObject([
    { kind: { value: { objectId: "top", point: { x: 300 * 64, y: 0 } } } },
    { kind: { value: { objectId: "in", point: { x: 200 * 64, y: 64 } } } },
  ]);
});
