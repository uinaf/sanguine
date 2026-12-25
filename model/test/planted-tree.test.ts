import { test } from "vite-plus/test";

import { damagesOfTrees, treeCases } from "../src/fixed-tree.ts";
import { Fault, RefusalReason } from "../src/messages.ts";
import { keyOf, longestKey } from "../src/placing.ts";
import type { Part } from "../src/values.ts";
import { isWrongTree, wrongTrees } from "./fixture-tree.ts";
import type { WrongTree } from "./fixture-tree.ts";
import { expectRow } from "./planted-row.ts";

type NamedRow = readonly [name: string, step: number, where: string, expected: Part, got: Part];

const cases = {
  create: "create at the top and in a parent",
  move: "move changes place and point",
  inside: "a move inside the same parent",
  leave: "a drag and a new order leave each other alone",
  oneEdit: "a parent and its child in one edit",
  deleted: "a parent that is deleted",
  into: "into itself, a child and a grandchild",
  change: "parent and child change places",
  delete: "delete a parent",
  emptied: "a parent that was emptied",
  oldDelete: "delete from an old screen",
  oldDrag: "drag and order from an old screen",
  fromMove: "from on a move",
  fromEdit: "from sees the changes before it in the edit",
  several: "several reasons fit",
  deepest: "the deepest level, and 1 more",
  keys: "order keys of each kind",
  full: "an object at its limit moves",
  manyMoves: "as many moves as an entry holds, and 1 more",
  manyOrders: "as many orders as an entry holds, and 1 more",
  manyDeletes: "as many deletes on the deepest level as an entry holds, and 1 more",
  stores: "what an entry stores",
  damage: "each damage of a place, loaded after good entries",
  group: "a group with cards moves",
  dropped: "a deep move is dropped, then another",
  bad: "a bad entry after a move that was right",
  guess: "a guess on a group that is gone",
  each: "each property by somebody else",
  bare: "objects without fields",
} as const;

const {
  fieldTwice,
  moved,
  objectDeleted,
  objectExists,
  objectMissing,
  parentDeleted,
  parentMissing,
  tooDeep,
  wouldLoop,
} = RefusalReason;

const toStore = "output.toStore";
const reason = "output.answers[].outcome.value.reason";
const listed = "output.changes.objects.length";
const writers = "output.toStore.entries[].writers";
const kindOfChange = "output.toStore.entries[].kind.value.changes[].kind.case";
const change = "output.toStore.entries[].kind.value.changes[].kind.value";
const onPages = "pages.decided: the right list of writers: [].id";

const loads = (damage: (typeof damagesOfTrees)[number]): NamedRow => [
  cases.damage,
  damagesOfTrees.indexOf(damage) + 1,
  "output.fault",
  Fault.badEntry,
  null,
];

const rows: Readonly<Record<WrongTree, NamedRow>> = {
  parent_before_object: [cases.create, 9, reason, objectExists, parentMissing],
  parent_not_checked: [cases.create, 5, toStore, null, undefined],
  own_id_is_a_parent: [cases.create, 7, toStore, null, undefined],
  move_leaves_the_point: [cases.move, 3, `${change}.point.x`, 5, 0],
  move_leaves_the_point_writer: [cases.move, 3, "decided.objects[].pointWriter.id", "ben", "ann"],
  writer_stays: [cases.move, 3, "decided.objects[].placeWriter.id", "ben", "ann"],
  same_place_skipped: [cases.move, 9, "decided.objects[].placeWriter.id", "eve", "dan"],
  drag_writes_the_place: [cases.leave, 3, "decided.objects[].placeWriter.id", "ann", "ben"],
  order_writes_the_point: [cases.leave, 5, "decided.objects[].pointWriter.id", "ben", "cat"],
  parent_from_a_later_change: [cases.oneEdit, 1, toStore, null, undefined],
  parent_from_the_start: [cases.oneEdit, 3, toStore, undefined, null],
  deleted_is_missing: [cases.deleted, 9, reason, objectDeleted, objectMissing],
  parent_deleted_is_missing: [cases.deleted, 5, reason, parentDeleted, parentMissing],
  loop_not_checked: [cases.into, 3, toStore, null, undefined],
  loop_only_itself: [cases.into, 5, toStore, null, undefined],
  loop_only_two_levels: [cases.into, 7, toStore, null, undefined],
  loop_only_at_the_end: [cases.change, 3, toStore, null, undefined],
  children_not_checked: [cases.delete, 3, toStore, null, undefined],
  children_go_too: [cases.delete, 3, toStore, null, undefined],
  children_from_the_start: [cases.delete, 7, toStore, undefined, null],
  left_child_still_counts: [cases.emptied, 5, toStore, undefined, null],
  refused_edit_counts_children: [cases.emptied, 9, toStore, undefined, null],
  from_ignored_on_delete: [cases.oldDelete, 5, toStore, null, undefined],
  from_top_is_absent: [cases.oldDelete, 7, toStore, null, undefined],
  drag_from_ignored: [cases.oldDrag, 5, toStore, null, undefined],
  order_from_ignored: [cases.oldDrag, 7, toStore, null, undefined],
  order_stays: [cases.fromMove, 11, `${change}.place.order`, keyOf("11"), keyOf("80")],
  from_ignored: [cases.fromMove, 5, toStore, null, undefined],
  from_against_the_new_parent: [cases.fromMove, 3, toStore, undefined, null],
  from_against_the_start: [cases.fromEdit, 3, toStore, null, undefined],
  drag_from_against_the_start: [cases.fromEdit, 5, toStore, null, undefined],
  from_checked_last: [cases.several, 5, reason, moved, parentMissing],
  depth_before_loop: [cases.several, 21, reason, wouldLoop, tooDeep],
  depth_after_content: [cases.several, 23, reason, tooDeep, fieldTwice],
  no_depth: [cases.deepest, 3, toStore, null, undefined],
  depth_1_less: [cases.deepest, 1, toStore, undefined, null],
  depth_1_more: [cases.deepest, 3, toStore, null, undefined],
  depth_without_what_is_inside: [cases.deepest, 13, toStore, null, undefined],
  key_cut: [cases.keys, 1, `${change}.place.order`, longestKey, longestKey.slice(0, 32)],
  equal_keys_refused: [cases.keys, 3, toStore, undefined, null],
  key_ending_in_0_refused: [cases.keys, 7, toStore, undefined, null],
  place_not_in_size: [cases.full, 7, toStore, null, undefined],
  key_in_size: [cases.full, 1, toStore, undefined, null],
  point_stays: [cases.move, 5, `${change}.point.x`, 7, 5],
  move_inside_is_an_order: [cases.inside, 3, kindOfChange, "moved", "orderSet"],
  move_inside_is_a_point: [cases.inside, 5, kindOfChange, "moved", "pointSet"],
  move_as_small_as_an_order: [cases.manyMoves, 3, toStore, null, undefined],
  order_as_small_as_a_point: [cases.manyOrders, 3, toStore, null, undefined],
  ancestors_not_in_size: [cases.manyDeletes, 3, toStore, null, undefined],
  replaced_from_the_start: [cases.stores, 3, `${change}.replacedPlace.parentId`, "g", "p"],
  deleted_without_place_writer: [cases.stores, 7, `${change}.object.placeWriter`, 4, 1],
  no_ancestors: [cases.stores, 7, `${change}.ancestors.length`, 2, 0],
  ancestors_from_the_start: [cases.stores, 7, `${change}.ancestors[].point.x`, 9, 3],
  ancestors_without_points: [cases.stores, 7, `${change}.ancestors[].point.x`, 9, 0],
  load_ignores_replaced_place: loads("replaced_order"),
  load_ignores_replaced_writer: loads("replaced_order_writer_listed"),
  load_ignores_replaced_point: loads("replaced_point"),
  load_ignores_deleted_place: loads("deleted_parent"),
  load_ignores_deleted_point: loads("deleted_point"),
  load_ignores_ancestors: loads("ancestor_id"),
  load_allows_loop: loads("moved_into_itself"),
  load_allows_no_parent: loads("created_nowhere"),
  load_allows_children: loads("child_left"),
  load_allows_depth: [
    cases.damage,
    damagesOfTrees.length + 2,
    "output.fault",
    Fault.badEntry,
    null,
  ],
  load_allows_no_place_writer: loads("point_writer_0"),
  load_allows_fewer_ancestors: loads("ancestor_missing"),
  move_writes_the_children: [cases.group, 6, "decided.objects[].placeWriter.id", "ann", "ben"],
  changes_misses_moves: [cases.group, 8, listed, 1, 0],
  changes_misses_drags: [cases.group, 11, listed, 1, 0],
  changes_misses_orders: [cases.group, 14, listed, 1, 0],
  changes_lists_the_parent: [cases.group, 8, listed, 1, 2],
  changes_lists_the_children: [cases.group, 8, listed, 1, 3],
  dropped_edit_stays: [cases.dropped, 5, toStore, undefined, null],
  bad_entry_leaves_a_part: [cases.bad, 4, toStore, undefined, null],
  guess_on_the_old_tree: [cases.guess, 8, "shown.length", 2, 5],
  place_writer_before_fields: [cases.each, 3, onPages, "ben", "ann"],
  point_writer_before_place: [cases.each, 5, onPages, "cat", "ann"],
  one_writer_for_place_and_point: [cases.each, 31, `${writers}.length`, 3, 2],
  writers_by_object: [cases.each, 22, `${writers}[].id`, "dan", "cat"],
  empty_object_names_nobody: [
    cases.bare,
    1,
    "pages.decided: each writer is on the list of its page",
    0,
    1,
  ],
  ancestor_names_a_writer: [cases.oldDelete, 19, `${writers}.length`, 2, 3],
};

test.for(Object.keys(wrongTrees).filter(isWrongTree))("%s gives its own mismatch", (wrong) => {
  const [name, ...row] = rows[wrong];

  expectRow(wrong, treeCases[`tree: ${name}`] ?? [], row);
});
