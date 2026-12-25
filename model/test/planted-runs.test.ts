import { expect, test } from "vite-plus/test";

import { compare } from "../src/compare.ts";
import { runDamages } from "../src/damage.ts";
import { placeOf } from "../src/failure.ts";
import { runCases } from "../src/fixed-runs.ts";
import { Fault, RefusalReason } from "../src/messages.ts";
import type { Part } from "../src/values.ts";
import { openCore } from "./fixture-core.ts";
import type { wrongRuns } from "./fixture-runs.ts";

type Row = readonly [name: string, step: number, where: string, expected: Part, got: Part];

const click = "one click puts it back, and a second one hears it";
const wasThere = "what was there before it";
const again = "it writes a field again, before and after somebody else";
const back = "what comes back after another run was undone";
const alike = "others with the same agent or the same person";
const gone = "an object that somebody deleted";
const made = "it created or deleted an object";
const open = "it is undone while it is open";
const ends = "ends, and what comes after them";
const empty = "nothing to put back";
const stranger = "who may not act";
const group = "all of it in one group";
const droppedOnes = "an undo and a start that are dropped";
const firstOfTwo = "two of them, the first one undone first";
const above = "an object that would be above its limit";
const changed = "what changed after an undo";
const guess = "requests in a preview";
const numbers = "the numbers of requests in a preview";
const strange = "requests that no core knows, and changes with a request";
const damaged = "each damage of its entries";

const toStore = "output.toStore";
const entry = `${toStore}.entries[]`;
const lines = `${entry}.kind.value.objects`;
const answer = "output.answers[].outcome";
const listed = "output.changes.objects.length";
const shown = "shown[].fields";

const stores = (name: string, step: number): Row => [name, step, toStore, null, undefined];

const refuses = (name: string, step: number): Row => [name, step, toStore, undefined, null];

const rows: Readonly<Record<keyof typeof wrongRuns, Row>> = {
  kept_is_overwritten: [click, 14, `${lines}[].back.length`, 0, 1],
  undo_is_the_writer: [click, 14, `${lines}[].back[].writer`, 2, 1],
  kept_not_listed: [click, 14, `${lines}.length`, 3, 2],
  kept_without_writer: [click, 14, `${lines}[].keptParts[].writer`, 2, 0],
  kept_by_who_asks: [click, 14, `${lines}[].keptParts[].writer`, 2, 1],
  second_undo_stored: stores(click, 17),
  goes_back_to_nothing: [wasThere, 7, `${lines}[].back[].value`, null, undefined],
  nothing_goes_away: [wasThere, 12, `${lines}[].back[].value`, undefined, null],
  first_value_back: [again, 13, `${entry}.writers.length`, 2, 1],
  own_value_back: [again, 13, `${entry}.writers[].id`, "ben", "bot"],
  value_without_its_writer: [again, 13, `${entry}.writers.length`, 2, 1],
  follows_by_the_log: [back, 13, `${entry}.writers.length`, 1, 2],
  compares_values: ["somebody sets the same value again", 9, `${entry}.writers.length`, 2, 1],
  same_agent_is_the_run: [alike, 15, `${entry}.writers.length`, 4, 2],
  same_person_is_the_run: [alike, 15, `${lines}[].back.length`, 1, 2],
  deleted_not_listed: [gone, 10, `${lines}.length`, 3, 2],
  deleted_twice_listed: [gone, 10, `${lines}[].keptParts.length`, 1, 2],
  deleted_comes_back: [gone, 10, `${lines}[].keptParts[].field`, "", "x"],
  created_is_undone_in_part: stores(made, 30),
  delete_forgotten: stores(made, 31),
  refused_create_counts: refuses(made, 52),
  undo_leaves_the_run_open: stores(open, 9),
  late_edit_saved: stores(open, 14),
  ended_run_goes_on: stores(ends, 21),
  end_twice: stores(ends, 19),
  ended_run_not_undone: refuses(ends, 25),
  may_act_before_undone: [click, 19, `${answer}.case`, "undone", "refused"],
  empty_undo_refused: refuses(empty, 10),
  run_not_checked: stores(stranger, 5),
  agent_not_checked: stores(stranger, 15),
  person_not_checked: stores(stranger, 10),
  by_hand_in_a_run: stores(stranger, 30),
  missing_and_ended_mixed: [
    stranger,
    5,
    `${answer}.value.reason`,
    RefusalReason.runEnded,
    RefusalReason.runMissing,
  ],
  end_of_missing_saved: stores(stranger, 34),
  person_starts: stores(stranger, 39),
  start_in_a_run: stores(stranger, 41),
  second_start: refuses(open, 10),
  end_not_loaded: stores("a start that is sent again", 19),
  start_not_settled: [back, 15, "decided.clients[].settled.length", 2, 0],
  run_seen_only_when_stored: [group, 3, `${toStore}.entries.length`, 4, 2],
  dropped_undo_counts: refuses(droppedOnes, 11),
  dropped_start_stays: stores(droppedOnes, 32),
  skips_undone_runs: [firstOfTwo, 16, `${entry}.writers.length`, 3, 2],
  undo_limit_off_by_one: refuses("an undo at the entry limit", 14),
  half_an_undo: [above, 10, "decided.objects[].fields[].value.kind.value", undefined, undefined],
  undo_above_object: stores(above, 10),
  kept_object_listed: [changed, 12, listed, 2, 3],
  back_object_not_listed: [changed, 12, listed, 2, 0],
  undo_in_the_guess: [guess, 10, `${shown}.length`, 6, 4],
  run_starts_in_the_guess: [guess, 10, `${shown}[].value.kind.value`, 1, 6],
  preview_stops_at_a_request: [guess, 10, `${shown}.length`, 6, 2],
  request_number_free: [numbers, 8, `${shown}.length`, 1, 2],
  request_ignored: [strange, 7, `${shown}[].value.kind.value`, 1, 9],
  unknown_request_is_no_change: [
    strange,
    14,
    `${answer}.value.reason`,
    RefusalReason.unknownKind,
    RefusalReason.noChanges,
  ],
  unknown_reason_saved: [
    strange,
    22,
    `${entry}.runEnded.reason: nothing unknown`,
    "a part of the schema",
    undefined,
  ],
  agent_becomes_a_person: stores(stranger, 25),
  run_on_the_list: [click, 14, `${entry}.writers.length`, 2, 3],
};

const all: ReadonlyArray<readonly [wrong: string, row: Row]> = Object.entries(rows);

test.for(all)("%s gives its own mismatch", ([wrong, [name, step, where, expected, got]]) => {
  const failure = compare((attempt) => openCore(wrong, attempt), runCases[`run: ${name}`] ?? []);
  expect(failure && [failure.step + 1, placeOf(failure)]).toEqual([step, where]);

  for (const [wanted, found] of [
    [expected, failure?.expected],
    [got, failure?.got],
  ]) {
    if (wanted !== undefined) {
      expect(found ?? null).toEqual(wanted);
    }
  }
});

test.for(runDamages)("a core that takes %s is caught at such an entry", (damage) => {
  const name = damage === "undo_value_longer" ? "an undo at the entry limit" : damaged;
  const ops = runCases[`run: ${name}`] ?? [];
  const failure = compare((attempt) => openCore(`loads_${damage}`, attempt), ops);

  expect(failure && [placeOf(failure), failure.expected, failure.got ?? null]).toEqual([
    "output.fault",
    Fault.badEntry,
    null,
  ]);
  expect(ops[failure?.step ?? -1]).toMatchObject({ tag: "load", damage });
});
