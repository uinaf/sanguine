import { expect, test } from "vite-plus/test";

import { compare } from "../src/compare.ts";
import { frameDamages } from "../src/damage.ts";
import { placeOf } from "../src/failure.ts";
import { damagesOfWriters, frameCases } from "../src/fixed-frame.ts";
import { Fault } from "../src/messages.ts";
import type { Part } from "../src/values.ts";
import { openCore } from "./fixture-core.ts";
import { isWrongFrame, wrongFrames } from "./fixture-frame.ts";
import type { WrongFrame } from "./fixture-frame.ts";

type Row = readonly [name: string, step: number, where: string, expected: Part, got: Part];

const inOrder = "writers in the order of the first use";
const sameId = "the same id by hand, in two runs and for two people";
const nobody = "nobody, and somebody who wrote nothing";
const newObject = "a new object has a field as nothing";
const otherOrder = "a deleted object whose fields came in another order";
const times = "the time of a group";
const eachDamage = "each damage, loaded after good entries";
const pages = "a list of writers for each page";
const noFields = "an author that no change names, and a page without fields";

const writers = "output.toStore.entries[].writers";
const savedAt = "output.toStore.entries[].savedAt";
const replacedWriter = "output.toStore.entries[].kind.value.changes[].kind.value.replacedWriter";

const { badEntry } = Fault;

const stepOf = (damage: (typeof damagesOfWriters)[number]): number =>
  (frameCases[`frame: ${eachDamage}`] ?? []).findIndex(
    (op) => op.tag === "load" && op.damage === damage,
  ) + 1;

const loads = (damage: (typeof damagesOfWriters)[number]): Row => [
  eachDamage,
  stepOf(damage),
  "output.fault",
  badEntry,
  null,
];

const refuses = (name: string, step: number): Row => [name, step, "output.fault", null, badEntry];

const rows: Readonly<Record<WrongFrame, Row>> = {
  same_id_is_same: [sameId, 5, `${writers}.length`, 2, 1],
  run_ignored: [sameId, 7, `${writers}.length`, 2, 1],
  person_ignored: loads("writer_other_person"),
  agent_lost: [sameId, 5, `${writers}[].agent`, { run: 1, personId: "ann" }, null],
  person_lost: [sameId, 5, `${writers}[].agent.personId`, "ann", "bot"],
  author_not_first: [inOrder, 5, `${writers}[].id`, "bot", "ann"],
  author_must_be_named: [noFields, 1, `${writers}.length`, 1, 0],
  author_twice: [sameId, 11, `${writers}.length`, 1, 2],
  writer_twice: [pages, 15, `${writers}.length`, 3, 7],
  last_field_first: [inOrder, 11, `${writers}[].id`, "bot", "ann"],
  written_order: [otherOrder, 9, `${writers}[].id`, "bot", "ben"],
  created_nothing_left_out: [newObject, 1, "decided.objects[].fields.length", 1, 0],
  unused_writer: [inOrder, 7, `${writers}.length`, 2, 3],
  nobody_is_the_author: [nobody, 5, replacedWriter, 0, 1],
  nothing_has_no_writer: [nobody, 7, `${writers}.length`, 2, 1],
  new_writer_as_replaced: [inOrder, 5, `${writers}.length`, 2, 1],
  time_goes_on: [times, 1, savedAt, 105, 106],
  time_corrected: [times, 5, savedAt, 100, 105],
  time_left_out: [times, 1, savedAt, 105, 1],
  older_time_refuses: [times, 5, "output.toStore", undefined, null],
  older_time_refused: refuses(times, 11),
  old_format: [sameId, 1, "output.toStore.entries[].format", 3, 1],
  older_format_loaded: loads("format_2"),
  newer_format_loaded: loads("format_4"),
  writers_in_size: ["many writers in an entry at the limit", 45, "output.toStore", undefined, null],
  page_writer_twice: [inOrder, 7, "pages.decided: the right list of writers: length", 3, 4],
  numbers_from_2: [sameId, 3, "pages.decided: each writer is on the list of its page", 1, 2],
  one_list_for_all_pages: [inOrder, 7, "pages.decided: the right list of writers: length", 0, 3],
  one_list_for_all_changes: [pages, 17, "pages.changes: the right list of writers: length", 2, 3],
  empty_page_names_somebody: [
    noFields,
    1,
    "pages.decided: the right list of writers: length",
    0,
    1,
  ],
  only_writer_left_out: [
    "the same value again by another run",
    8,
    "output.changes.objects.length",
    1,
    0,
  ],
  unknown_entry_skipped: loads("unknown_entry"),
  unreadable_entry_skipped: loads("time_missing"),
  unknown_field_refused: refuses(eachDamage, stepOf("unknown_field")),
  list_not_compared: loads("writer_unused"),
  numbers_not_compared: loads("replaced_writer_listed"),
  deleted_writers_not_compared: loads("deleted_writer_listed"),
  unused_not_seen: loads("writer_unused"),
  order_not_compared: loads("writers_swapped"),
  twice_not_seen: loads("author_twice"),
};

test.for(Object.keys(wrongFrames).filter(isWrongFrame))("%s gives its own mismatch", (wrong) => {
  const [name, step, where, expected, got] = rows[wrong];

  const failure = compare(
    (attempt) => openCore(wrong, attempt),
    frameCases[`frame: ${name}`] ?? [],
  );

  expect(failure && [failure.step + 1, placeOf(failure), failure.got ?? null]).toEqual([
    step,
    where,
    got,
  ]);

  if (expected !== undefined) {
    expect(failure?.expected ?? null).toEqual(expected);
  }
});

test("each damage of the frame is loaded with entries of several writers", () => {
  expect(damagesOfWriters).toEqual(expect.arrayContaining([...frameDamages]));
});
