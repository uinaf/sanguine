import { defineCanvas, defineNode, field } from "@sanguine.build/core/define";
import { expect, test } from "vite-plus/test";
import { readBuilt } from "../../../tools/built.ts";
import { openReviewSubject } from "../src/subject.ts";

const fields = { status: field.string() };
const size = { width: 80, height: 40 };
const Card = defineNode("card", { fields, size });
const Note = defineNode("note", { fields, size });
const canvas = defineCanvas("board", { nodes: [Card, Note] });

test("a review subject keeps its type and counts only confirmed edits", async () => {
  const module = await WebAssembly.compile(await readBuilt("core"));
  const save = await openReviewSubject(module, canvas, "first", "writer");
  const first = await save(Card.create({ status: "open" }));
  expect(first.revision).toBe(1);
  await expect(save(Note.create({ status: "new" }))).rejects.toThrow("once");

  if (first.node.type !== "card") {
    throw new Error("Expected a card");
  }

  const update = Card.update(first.node, { status: "closed" });
  await expect(save({ ...update, type: "note" })).rejects.toThrow("type");
  const second = await save(update);
  expect(second).toMatchObject({ revision: 2, node: { id: first.node.id, status: "closed" } });
});
