import { largestName } from "@sanguine.build/core/inside";
import {
  decodeEditContent,
  encodeEditContent,
  type CanvasObject,
  type Change as SavedChange,
} from "@sanguine.build/proto/v1";
import { check, minLength, pipe, string, toLowerCase } from "valibot";
import { describe, expect, test } from "vite-plus/test";

import {
  type AnyNodeOf,
  type ChangeFor,
  defineCanvas,
  defineNode,
  field,
  type FieldSchema,
  type KnownChanges,
  type NodeOf,
  readChange,
  readNode,
  type ResultsOf,
  writeChanges,
} from "../src/define/define.ts";
import { withWriters } from "../src/entries.ts";

const Task = defineNode("task", {
  fields: {
    title: field.string(),
    week: field.whole({ min: 1, max: 53 }),
    done: field.boolean(),
    color: field.oneOf("red", "blue"),
    owner: field.nullable(field.string()),
  },
  defaults: { done: false, color: "red", owner: null },
  label: "title",
  size: { width: 180, height: 80.5 },
});

const Note = defineNode("note", {
  fields: { text: pipe(string(), minLength(2, "must have 2 letters")) },
  size: { width: 100, height: 100 },
});

const Plan = defineCanvas("plan", { nodes: [Task, Note] });

const newIds = () => {
  let last = 0;

  return () => `node-${++last}`;
};

const write = (...changes: ReadonlyArray<ChangeFor<typeof Plan>>) =>
  writeChanges(Plan, changes, newIds());

function saved(...changes: ReadonlyArray<ChangeFor<typeof Plan>>): Array<SavedChange> {
  const written = write(...changes);

  if (written.tag === "invalid") {
    throw new Error(written.message);
  }

  return written.changes;
}

function objectFrom([change]: ReadonlyArray<SavedChange>): CanvasObject {
  if (change?.kind.case !== "create") {
    throw new Error("this is no create");
  }

  const { objectId: id, type, fields, place, point } = change.kind.value;

  return {
    ...{ id, type, place, placeWriter: 1, point, pointWriter: 1 },
    fields: fields.map((each) => ({ ...each, writer: 1 })),
  };
}

function readTask(object: CanvasObject): NodeOf<typeof Task> {
  const node = readNode(Plan, object);

  if (node?.type !== "task") {
    throw new Error("this is no task");
  }

  return node;
}

const task = readTask(objectFrom(saved(Task.create({ title: "Paint", week: 3 }))));

describe("a node that is written and read again", () => {
  test("has the same values, the defaults, and its size in pixels", () => {
    expect(task).toEqual({
      ...{ id: "node-1", type: "task", parent: null, x: 0, y: 0, width: 180, height: 80.5 },
      ...{ title: "Paint", week: 3, done: false, color: "red", owner: null },
    });
  });

  test("stands where it was put, in steps of 1/64 pixel", () => {
    const at = { x: -10.5, y: 0.01, width: 20 };
    const object = objectFrom(saved(Task.create({ title: "", week: 53, owner: "Ada" }, at)));

    expect(object.point).toEqual({ x: -672, y: 1 });
    expect(object.fields.map(({ name }) => name)).not.toContain("x");
    expect(readNode(Plan, object)).toMatchObject({
      ...{ x: -10.5, y: 1 / 64, width: 20, height: 80.5, owner: "Ada" },
    });
  });

  test("has the size of its type when a part of the place is undefined", () => {
    // @ts-expect-error an app without exactOptionalPropertyTypes can write this
    const change = Note.create({ text: "ok" }, { x: 1, y: 2, width: undefined });

    expect(readNode(Plan, objectFrom(saved(change)))).toMatchObject({
      ...{ x: 1, y: 2, width: 100, height: 100 },
    });
  });

  test("reads the same from an object with its whole writers", () => {
    const object = objectFrom(saved(Note.create({ text: "ok" })));
    const [written] = withWriters({ objects: [object], writers: [{ id: "ann" }] });

    expect(written && readNode(Plan, written)).toEqual(readNode(Plan, object));
    expect(written?.fields[0]?.writer).toEqual({ id: "ann" });
  });

  test("fits the messages of the protocol", () => {
    const changes = saved(
      Task.create({ title: "é 漢字 🎈", week: 1 }),
      Task.update(task, { done: true, owner: "Bo" }),
      Note.create({ text: "ok" }),
      Task.remove(task),
    );

    const encoded = encodeEditContent({ run: 0, countsIn: "", ...largestName, changes });

    expect(encoded.ok && decodeEditContent(encoded.bytes)).toMatchObject({
      ok: true,
      value: { changes },
    });
  });
});

test("each change has the id of its node, in order", () => {
  expect(
    write(Task.create({ title: "a", week: 1 }), Task.remove(task), Note.create({ text: "ok" })),
  ).toMatchObject({ tag: "changes", ids: ["node-1", "node-1", "node-2"] });
});

test("a group can choose canvas order keys, which count towards the encoded size", () => {
  const changes = [Note.create({ text: "one" }), Note.create({ text: "two" })];
  const order = new Uint8Array(64).fill(255);
  let key = 1;
  const result = writeChanges(Plan, changes, newIds(), () => order.fill(key++));

  if (result.tag !== "changes") {
    expect.fail(result.message);
  }

  order.fill(0);
  expect(result.changes.map((change) => objectFrom([change]).place)).toEqual([
    { parentId: "", order: new Uint8Array(64).fill(1) },
    { parentId: "", order: new Uint8Array(64).fill(2) },
  ]);
  expect(objectFrom(saved(...changes)).place).toEqual({ parentId: "", order: Uint8Array.of(128) });

  for (const length of [0, 65]) {
    expect(writeChanges(Plan, changes, newIds(), () => new Uint8Array(length)).tag).toBe("invalid");
  }

  const text = "a".repeat(65_420);
  const large = Array.from({ length: 16 }, () => Note.create({ text }));
  expect(writeChanges(Plan, large, newIds()).tag).toBe("changes");
  expect(writeChanges(Plan, large, newIds(), () => new Uint8Array(64)).tag).toBe("invalid");
});

test("an update writes only the fields that it names", () => {
  expect(saved(Task.update(task, { week: 4 }))).toEqual([
    {
      seenUpTo: 0,
      kind: {
        case: "setField",
        value: {
          objectId: "node-1",
          field: { name: "week", value: { kind: { case: "whole", value: 4 } } },
        },
      },
    },
  ]);
});

const whole = (name: string, value: number) => ({
  seenUpTo: 0,
  kind: {
    case: "setField",
    value: { objectId: "node-1", field: { name, value: { kind: { case: "whole", value } } } },
  },
});

const point = (x: number, y: number) => ({
  seenUpTo: 0,
  kind: {
    case: "setPoint",
    value: { objectId: "node-1", from: { parentId: "" }, point: { x, y } },
  },
});

describe("a move", () => {
  test("writes only the parts that it names, in steps of 1/64 pixel", () => {
    expect(saved(Task.move(task, { x: -10.5, y: 0.01 }))).toEqual([point(-672, 1)]);
    expect(saved(Task.move(task, { width: 20 }))).toEqual([whole("width", 1280)]);
    expect(saved(Task.move(task, { x: 0, y: 1, width: 2, height: 3 }))).toEqual([
      ...[point(0, 64), whole("width", 128), whole("height", 192)],
    ]);
  });

  test("sends the other part of the point as the given node has it", () => {
    const placed = { ...task, x: 2, y: 3 };

    expect(saved(Task.move(placed, { x: 5 }))).toEqual([point(320, 192)]);
    expect(saved(Task.move(placed, { y: 5 }))).toEqual([point(128, 320)]);
  });

  test("leaves a part alone that is undefined", () => {
    // @ts-expect-error an app without exactOptionalPropertyTypes can write this
    expect(saved(Task.move(task, { x: 1, width: undefined }))).toEqual([point(64, 0)]);
  });

  test("refuses a name that it does not know, and moves nothing", () => {
    const to = { x: 80, wisth: 240 };

    expect(write(Task.move(task, to))).toEqual({
      ...{ tag: "invalid", field: "wisth" },
      message: "A move of task has no wisth. It takes x, y, width, height, parent.",
    });
  });

  test("goes into one edit with a changed field", () => {
    expect(write(Task.move(task, { x: 1 }), Task.update(task, { week: 4 }))).toMatchObject({
      ...{ tag: "changes", ids: ["node-1", "node-1"] },
    });
  });
});

describe("an object that does not fit is no node", () => {
  const object = objectFrom(saved(Task.create({ title: "Paint", week: 3 })));

  const having = (name: string, kind: CanvasObject["fields"][number]["value"]["kind"]) => ({
    ...object,
    fields: object.fields.map((each) => (each.name === name ? { ...each, value: { kind } } : each)),
  });

  const without = (name: string) => ({
    ...object,
    fields: object.fields.filter((each) => each.name !== name),
  });

  test.each([
    ["another type", { ...object, type: "other" }],
    ["a week above the highest", having("week", { case: "whole", value: 54 })],
    ["a text for a number", having("week", { case: "text", value: "3" })],
    ["bytes", having("title", { case: "data", value: new Uint8Array() })],
    ["a kind that a newer version saved", having("done", { case: "unknown" })],
    ["no title", without("title")],
    ["no width", without("width")],
  ])("%s", (_, given) => {
    expect(readNode(Plan, given)).toBeUndefined();
  });

  test("but a missing field with a default gets it, and a strange field is left out", () => {
    const { fields } = without("color");
    const strange = fields.map((each) => (each.name === "done" ? { ...each, name: "old" } : each));

    expect(readNode(Plan, { ...object, fields: strange })).toEqual(task);
  });
});

const isLink = (text: string): boolean => new URL(text).host !== "";

const linkPlan = (url: FieldSchema<string>) => {
  const Link = defineNode("link", { fields: { url }, size: { width: 1, height: 1 } });

  return { Link, Links: defineCanvas("links", { nodes: [Link] }) };
};

describe("a check of another library that throws an error", () => {
  const throwing = pipe(string(), check(isLink));

  const rejecting: FieldSchema<string> = {
    "~standard": {
      ...{ version: 1, vendor: "zod" },
      validate: async (value) => throwing["~standard"].validate(value),
    },
  };

  const object = {
    ...objectFrom(saved(Note.create({ text: "no link" }))),
    type: "link",
  };

  const link = {
    ...object,
    fields: object.fields.map((each) => (each.name === "text" ? { ...each, name: "url" } : each)),
  };

  test.each([
    ["at once, as in Valibot", throwing],
    ["as a promise, as in Zod", rejecting],
  ])("leaves the node out: %s", (_, url) => {
    expect(readNode(linkPlan(url).Links, link)).toBeUndefined();
  });

  test("is not hidden while an app writes", () => {
    const { Link, Links } = linkPlan(throwing);
    const late = linkPlan(rejecting);

    expect(() => writeChanges(Links, [Link.create({ url: "no link" })], newIds())).toThrow(
      "Invalid URL",
    );
    expect(
      writeChanges(late.Links, [late.Link.create({ url: "no link" })], newIds()),
    ).toMatchObject({
      message:
        "url of link has a check that takes time or throws an error, and a field must be checked at once.",
    });
  });
});

const planWith = (fields: Parameters<typeof defineNode>[1]["fields"]) =>
  defineCanvas("plan", {
    nodes: [defineNode("note", { fields, size: { width: 100, height: 100 } })],
  });

test("a node that is left out stays as it is, and comes back when the definition fits again", () => {
  const before = planWith({ text: field.string() });
  const stricter = planWith({ text: field.string(), author: field.string() });
  const object = objectFrom(saved(Note.create({ text: "keep me" })));
  const asSaved = structuredClone(object);

  expect(readNode(stricter, object)).toBeUndefined();
  expect(object).toEqual(asSaved);
  expect(readNode(before, object)).toMatchObject({ id: "node-1", text: "keep me" });
});

describe("a wrong value is an answer that names the field", () => {
  const late = pipe(string(), toLowerCase());
  const Shout = defineNode("shout", { fields: { text: late }, size: { width: 1, height: 1 } });
  const Other = defineCanvas("other", { nodes: [Shout] });

  test.each([
    ["week", Task.update(task, { week: 54 }), "week of task must be 53 or less."],
    ["week", Task.update(task, { week: 2.5 }), "week of task must be a whole number."],
    // @ts-expect-error no such color
    ["color", Task.update(task, { color: "pink" }), "color of task must be one of red, blue."],
    // @ts-expect-error a number for a flag
    ["done", Task.update(task, { done: 1 }), "done of task must be true or false."],
    // @ts-expect-error x is no field of its own
    ["x", Task.update(task, { x: 1 }), "task has no field x."],
    // @ts-expect-error no title
    ["title", Task.create({ week: 1 }), "A new task needs title."],
    // @ts-expect-error a title that is not there
    ["title", Task.create({ title: undefined, week: 1 }), "A new task needs title."],
    ["text", Note.create({ text: "a" }), "text of note must have 2 letters."],
    [
      "x",
      Note.create({ text: "ok" }, { x: Number.NaN, y: 0 }),
      "x of note must be a number of pixels.",
    ],
    // @ts-expect-error a text for a number
    ["x", Note.create({ text: "ok" }, { x: "5", y: 0 }), "x of note must be a number of pixels."],
    // @ts-expect-error null for a number
    ["y", Note.create({ text: "ok" }, { x: 0, y: null }), "y of note must be a number of pixels."],
    // @ts-expect-error a big number for a number
    ["y", Note.create({ text: "ok" }, { x: 0, y: 1n }), "y of note must be a number of pixels."],
    [
      "width",
      Note.create({ text: "ok" }, { x: 0, y: 0, width: 0 }),
      "width of note must be a number of pixels above 0.",
    ],
    [
      "title",
      Task.update(task, { title: "a".repeat(70_000) }),
      "title is too long, or it is no valid text.",
    ],
    ["title", Task.update(task, { title: "\uD800" }), "title is too long, or it is no valid text."],
    ["", Task.update(task, {}), "There is nothing to save."],
    // @ts-expect-error a move needs one part
    ["", Task.move(task, {}), "There is nothing to save."],
    ["x", Task.move(task, { x: Number.NaN }), "x of task must be a number of pixels."],
    ["y", Task.move(task, { y: -(2 ** 41) }), "y of task is too far away from 0."],
    [
      "height",
      Task.move(task, { x: 1, height: 0 }),
      "height of task must be a number of pixels above 0.",
    ],
  ])("%s: %#", (name, change, message) => {
    expect(write(change)).toEqual({ tag: "invalid", field: name, message });
  });

  test("no change at all", () => {
    expect(write()).toEqual({ tag: "invalid", field: "", message: "There is nothing to save." });
  });

  test("too many changes for one edit", () => {
    const text = "a".repeat(60_000);

    expect(write(...Array.from({ length: 100 }, () => Note.create({ text })))).toEqual({
      tag: "invalid",
      field: "",
      message: "These changes are too large for one edit. Save them in smaller steps.",
    });
  });

  test("a type that the canvas does not have", () => {
    // @ts-expect-error other has no tasks
    expect(writeChanges(Other, [Task.remove(task)], newIds())).toEqual({
      tag: "invalid",
      field: "type",
      message: "other has no task nodes. Add that type to nodes in defineCanvas.",
    });
  });

  test("a check that would change the value", () => {
    expect(writeChanges(Other, [Shout.create({ text: "A" })], newIds())).toMatchObject({
      message: "text of shout has a check that changes the value, and a field may only be checked.",
    });
  });
});

describe("a change of an edit in the words of the app", () => {
  test("shows pixels and the values", () => {
    const [created, updated, moved, removed] = saved(
      Note.create({ text: "ok" }, { x: 1.5, y: 2 }),
      Task.update(task, { week: 4 }),
      Task.move(task, { x: 1.5, y: 2 }),
      Task.remove(task),
    ).map((change) => readChange(Plan, change, "task"));

    expect(created).toEqual({
      ...{ kind: "create", node: "node-1", type: "note" },
      fields: { text: "ok", x: 1.5, y: 2, width: 100, height: 100 },
    });
    expect(updated).toEqual({ kind: "update", node: "node-1", type: "task", fields: { week: 4 } });
    expect(moved).toEqual({
      ...{ kind: "update", node: "node-1", type: "task", fields: { x: 1.5, y: 2 } },
    });
    expect(removed).toEqual({ kind: "remove", node: "node-1", type: "task", fields: {} });
  });

  test("never throws for one that this version does not know", () => {
    expect(readChange(Plan, { seenUpTo: 0, kind: { case: "unknown" } }, undefined)).toEqual({
      ...{ kind: "update", node: "", type: undefined, fields: {} },
    });
  });
});

const withFields = (count: number) => () =>
  defineNode("a".repeat(64), {
    fields: Object.fromEntries(
      Array.from({ length: count }, (_, at) => [`field${at}`, field.boolean()]),
    ),
    size: { width: 1, height: 1 },
  });

describe("a mistake in a definition is found at the start", () => {
  const size = { width: 1, height: 1 };

  test("a field with a name that every node has", () => {
    expect(() =>
      // @ts-expect-error Every node already has its own x
      defineNode("bad", { fields: { x: field.whole() }, size }),
    ).toThrow("Every node already has its own x. Give this field of bad another name.");
  });

  test.each(["", "a".repeat(65), "\uD800"])("a name that cannot be saved: %j", (name) => {
    const why = `"${name}" cannot be a name. It is empty, too long, or no valid text.`;

    expect(() => defineNode(name, { fields: {}, size })).toThrow(why);
    expect(() => defineNode("bad", { fields: { [name]: field.string() }, size })).toThrow(why);
  });

  test("too many fields for one node", () => {
    expect(withFields(1012)).not.toThrow();
    expect(withFields(1013)).toThrow("has too many fields for one node.");
  });

  test("a default that does not fit", () => {
    expect(() =>
      defineNode("bad", { fields: { week: field.whole({ max: 5 }) }, defaults: { week: 6 }, size }),
    ).toThrow("The default for week of bad must be 5 or less.");
  });

  test.each([0, -1, 0.001, Number.NaN, Infinity])("a width of %d", (width) => {
    expect(() => defineNode("bad", { fields: {}, size: { width, height: 1 } })).toThrow(
      "The size of bad needs a width and a height of at least 1/64 pixel.",
    );
  });

  test("two types with one name", () => {
    expect(() => defineCanvas("plan", { nodes: [Note, Note] })).toThrow(
      "plan has two types of node with the name note. Give one another name.",
    );
  });
});

test("a wrong use does not compile", () => {
  const known = <const Changes extends ReadonlyArray<object>>(
    ...changes: Changes & KnownChanges<typeof Plan, Changes>
  ) => changes.length;

  const Other = defineNode("other", { fields: {}, size: { width: 1, height: 1 } });

  const uses = [
    // @ts-expect-error a new task needs a week
    () => Task.create({ title: "a" }),
    // @ts-expect-error a week is a number
    () => Task.create({ title: "a", week: "3" }),
    // @ts-expect-error no such color
    () => Task.update(task, { color: "green" }),
    // @ts-expect-error a remove needs the node that was read
    () => Task.remove(task.id),
    // @ts-expect-error a move needs the node that was read
    () => Task.move(task.id, { x: 0 }),
    // @ts-expect-error a move changes no field
    () => Task.move(task, { x: 0, week: 4 }),
    // @ts-expect-error a task is no note
    () => Note.remove(task),
    // @ts-expect-error a type needs a size
    () => defineNode("bare", { fields: {} }),
    // @ts-expect-error the label is a field with a text
    () => defineNode("bad", { fields: { a: field.whole() }, label: "a", size: task }),
    // @ts-expect-error plan has no other nodes
    () => known(Other.create({})),
    () => known(Task.remove(task), Note.create({ text: "ok" })),
  ];

  type Results = ResultsOf<
    readonly [ReturnType<typeof Task.create>, ReturnType<typeof Task.remove>]
  >;

  const results: Results = [task, null];
  const names: Array<AnyNodeOf<typeof Plan>["type"]> = ["task", "note"];

  expect([uses.length, results.length, names.length]).toEqual([11, 2, 2]);
});
