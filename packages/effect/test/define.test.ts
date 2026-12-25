import { type Change, writeChanges } from "@sanguine.build/core/define";
import { Schema } from "effect";
import { expect, test } from "vite-plus/test";

import { defineCanvas, defineNode, field, type NodeOf } from "../src/effect.ts";

const size = { width: 100, height: 50 };
const Owner = Schema.String.pipe(Schema.brand("Owner"));

const Task = defineNode("task", {
  fields: {
    title: Schema.String,
    week: Schema.Int.check(Schema.isBetween({ minimum: 1, maximum: 53 })),
    risk: Schema.Literals(["low", "high"]),
    owner: Schema.NullOr(Owner),
    points: field.whole({ min: 0 }),
  },
  defaults: { owner: null, points: 1 },
  label: "title",
  size,
});

const Plan = defineCanvas("plan", { nodes: [Task] });

const write = (change: Change<"task">) => {
  const written = writeChanges(Plan, [change], () => "id");

  return written.tag === "invalid" ? written.message : written.tag;
};

const create = (fields: object): Change<"task"> => ({
  ...{ kind: "create", type: "task", fields, at: undefined },
});

const good = { title: "Ship", week: 10, risk: "low" } as const;

test("a Schema of Effect is a field, and the node has its type", () => {
  const week = ({ week: now }: NodeOf<typeof Task>): number => now;
  const risk = ({ risk: now }: NodeOf<typeof Task>): "low" | "high" => now;

  expect([week, risk]).toHaveLength(2);
  expect(write(Task.create(good))).toBe("changes");
  expect(write(Task.create({ ...good, owner: Owner.make("ada"), points: 3 }))).toBe("changes");
});

test.each([
  [{ week: 54 }, "week of task Expected a value between 1 and 53"],
  [{ week: 2.5 }, "week of task Expected an integer"],
  [{ risk: "medium" }, 'risk of task Expected "low" | "high"'],
  [{ owner: 3 }, "owner of task Expected string | null"],
  [{ points: -1 }, "points of task must be 0 or more"],
])("a wrong value %o is refused with its field", (wrong, message) => {
  expect(write(create({ ...good, ...wrong }))).toContain(message);
});

test("a schema that quietly changes a value is refused when it is used", () => {
  const Note = defineNode("task", { fields: { text: Schema.Trim }, size });

  const written = writeChanges(
    defineCanvas("notes", { nodes: [Note] }),
    [Note.create({ text: " padded " })],
    () => "id",
  );

  expect(written).toMatchObject({ tag: "invalid" });
});

test("wrong definitions and wrong changes do not compile", () => {
  const wrong = [
    // @ts-expect-error every node has its own x
    () => defineNode("place", { fields: { x: Schema.Int }, size }),
    // @ts-expect-error it is stored as a text and read as a number
    () => defineNode("number", { fields: { count: Schema.NumberFromString }, size }),
    // @ts-expect-error a list cannot be stored
    () => defineNode("list", { fields: { names: Schema.Array(Schema.String) }, size }),
    // @ts-expect-error a default for a field that is not there
    () => defineNode("default", { fields: { title: Schema.String }, defaults: { week: 1 }, size }),
    // @ts-expect-error no such field
    () => Task.create({ ...good, wek: 1 }),
    // @ts-expect-error no such risk
    () => Task.create({ ...good, risk: "medium" }),
    // @ts-expect-error the title is missing
    () => Task.create({ week: 1, risk: "low" }),
  ];

  expect(wrong).toHaveLength(7);
});
