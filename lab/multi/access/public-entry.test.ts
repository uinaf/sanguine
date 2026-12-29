import { ask, StateCopy } from "@sanguine.build/core";
import { expect, test } from "vite-plus/test";
import { readObjects } from "../../../apps/www/src/room/receipt.ts";
import {
  bareCore,
  bytesOf,
  created,
  deleted,
  entry,
  fieldSet,
  line,
  object,
  started,
  undone,
} from "../../../packages/core/test/words.ts";
import { markOf } from "../mark.ts";
import { publicEntry } from "./public-entry.ts";

const hidden = new Set(["one"]);
const original = "private-original";
const moved = "private-moved";

const rows = [
  entry("A1/a", "ann", [
    created("one", { ink: original }, "stroke"),
    created("two", { ink: "white" }, "stroke"),
  ]),
  started("R1/a", "bot 2/ann"),
  entry("R2/a", "bot 2/ann", [
    fieldSet("one", "ink", moved, original, "ann"),
    fieldSet("two", "ink", "red", "white", "ann"),
  ]),
  undone(
    "A2/a",
    "ann",
    2,
    line("one", { ink: [moved, original, "ann"] }),
    line("two", { ink: ["red", "white", "ann"] }),
  ),
  entry("A3/a", "ann", [deleted(object("one", { ink: [original, "ann"] }, "stroke"))]),
];

test("public history keeps peer ink through a run and undo without sending any version of removed ink", async () => {
  const core = await bareCore();
  const journal = rows.map(bytesOf);

  for (const [after, raw] of journal.entries()) {
    const entry = publicEntry(raw, hidden);
    expect(new TextDecoder().decode(entry)).not.toContain("private-");
    expect(ask(core, { case: "load", value: { after, entries: [entry] } }).case).toBe("done");
    const marks = readObjects(core, StateCopy.confirmed).map(markOf);
    expect(marks.find((mark) => mark.id === "one")?.ink).toBe(after === 4 ? undefined : "");
    expect(marks.find((mark) => mark.id === "two")?.ink).toBe(after === 2 ? "red" : "white");
  }

  expect(journal).toEqual(rows.map(bytesOf));
});

test("an unreadable or future entry cannot pass through a filtered history", () => {
  expect(() => publicEntry(new Uint8Array([255]), hidden)).toThrow();
  expect(() => publicEntry(bytesOf(entry("A1/a", "ann", [], 6)), hidden)).toThrow();
});

test("a blanked change preserves the absence of a field when undo removes it", async () => {
  const core = await bareCore();

  const journal = [
    entry("A1/a", "ann", [created("one", {}, "stroke")]),
    started("R1/a", "bot 2/ann"),
    entry("R2/a", "bot 2/ann", [fieldSet("one", "ink", moved, null)]),
    undone("A2/a", "ann", 2, line("one", { ink: [moved] })),
  ].map(bytesOf);

  const originalCore = await bareCore();
  expect(ask(originalCore, { case: "load", value: { after: 0, entries: journal } }).case).toBe(
    "done",
  );
  const entries = journal.map((raw) => publicEntry(raw, hidden));
  expect(ask(core, { case: "load", value: { after: 0, entries } }).case).toBe("done");
  expect(readObjects(core, StateCopy.confirmed)[0]?.fields).toEqual([]);
});
