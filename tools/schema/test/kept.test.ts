import { createHash } from "node:crypto";
import { expect, test } from "vite-plus/test";

import { decodeEdit, encodeEdit, encodeEditContent } from "../../../proto/gen/v1.ts";
import kept from "./kept-by-protocol-8.json" with { type: "json" };

const same = ["creates two objects", "starts a run", "ends a run", "undoes a run"] as const;

const old = [
  "sets a field",
  "sets a point",
  "sets an order",
  "moves",
  "deletes",
  "creates one object and changes another",
] as const;

test("each kept edit is in one of the two lists", () => {
  expect([...same, ...old].toSorted()).toEqual(Object.keys(kept).toSorted());
});

test.each(same)("protocol 9 writes the same bytes and the same digest: %s", (name) => {
  const { edit, digest } = kept[name];
  const read = decodeEdit(Uint8Array.from(Buffer.from(edit, "hex")));

  if (!read.ok) {
    throw new Error(read.refusal.reason);
  }

  const [again, content] = [encodeEdit(read.value), encodeEditContent(read.value)];

  if (!again.ok || !content.ok) {
    throw new Error("it can be read, but not written");
  }

  expect(Buffer.from(again.bytes).toString("hex")).toBe(edit);
  expect(createHash("sha256").update(content.bytes).digest("hex")).toBe(digest);
});

test.each(old)("protocol 9 does not read an edit without a type: %s", (name) => {
  const read = decodeEdit(Uint8Array.from(Buffer.from(kept[name].edit, "hex")));

  expect(read.ok ? "read" : read.refusal.reason).toBe("missing");
});
