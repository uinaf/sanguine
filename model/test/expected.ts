import { Fault, RefusalReason } from "../src/messages.ts";
import type { Op } from "../src/run.ts";
import type { Part } from "../src/values.ts";
import type { WrongAnswer } from "./fixture-core.ts";

/** The wrong part of the output that proves this break and no other mistake. */
export interface Mismatch {
  readonly op: Op["tag"];
  /** The place without its indexes. */
  readonly where: string;
  /** Left out when any value there is this break. */
  readonly expected?: Part;
  readonly got?: Part;
  /** The fixed case that shows it, when only a large one can. */
  readonly fixed?: string;
}

const fields = "output.toStore.entries[].changes[].kind.value";
const outcome = "output.answers[].outcome";
const atLimits = "objects and entries at their limits and 1 above";
const { badEntry, readInterrupted, unreadable, wrongHead, wrongPosition } = Fault;

const { editTooLarge, numberReused, objectDeleted, objectMissing } = RefusalReason;

/** Taken from SPEC.md. The comment names the section that the core breaks there. */
export const mismatches: Readonly<Record<WrongAnswer, Mismatch>> = {
  one_value: {
    op: "decide",
    where: `${fields}.field.value.kind.value`,
    expected: 128,
    got: 129,
  },
  resend_saved_twice: {
    op: "decide",
    where: `${outcome}.case`,
    expected: "saved",
    got: "refused",
  },
  digest_ends_only: {
    op: "decide",
    where: `${outcome}.case`,
    expected: "refused",
    got: "saved",
  },
  digest_ignored: {
    op: "decide",
    where: `${outcome}.case`,
    expected: "refused",
    got: "saved",
  },
  highest_number_only: {
    op: "decide",
    where: `${outcome}.value.reason`,
    expected: objectMissing,
    got: numberReused,
  },
  reused_raises_floor: { op: "decide", where: "decided.clients[].floor" },
  forgotten_is_refused: {
    op: "decide",
    where: `${outcome}.case`,
    expected: "forgotten",
    got: "refused",
  },
  floor_not_capped: { op: "decide", where: "decided.clients[].floor" },
  refusal_leaves_early: { op: "stored", where: "output.answers.length" },
  confirmed_too_early: { op: "decide", where: "confirmed.head" },
  empty_decide_released: {
    op: "decide",
    where: "output.answers: at least one when released",
    expected: 1,
    got: 0,
  },
  late_head_accepted: { op: "stored", where: "output.fault", expected: wrongHead, got: null },
  forget_keeps_decided: { op: "dropped", where: "decided.head" },
  drop_keeps_group: {
    op: "dropped",
    where: `${outcome}.case`,
    expected: "refused",
    got: "saved",
  },
  drop_not_remembered: { op: "dropped", where: "decided.clients[].settled.length" },
  shared_between_cores: {
    op: "decide",
    where: `${outcome}.value.reason`,
    expected: objectMissing,
    got: objectDeleted,
  },
  full_object_stays: { op: "decide", where: "output.toStore", got: null, fixed: atLimits },
  entry_limit_off_by_one: { op: "decide", where: "output.toStore", got: null, fixed: atLimits },
  thousand_changes_refused: {
    op: "decide",
    where: "output.toStore",
    got: null,
    fixed: "as many changes as an edit can have",
  },
  size_before_changes: {
    op: "decide",
    where: `${outcome}.value.reason`,
    expected: objectMissing,
    got: editTooLarge,
    fixed: "repeated writes, one below and one above the entry limit",
  },
  characters_not_bytes: { op: "decide", where: "output.toStore", expected: null },
  names_have_no_size: {
    op: "decide",
    where: "output.toStore",
    expected: null,
    fixed: "an entry of writes 1 above the limit",
  },
  full_entry_not_loaded: {
    op: "restart",
    where: "output.fault",
    expected: null,
    got: badEntry,
    fixed: atLimits,
  },
  limits_not_loaded: { op: "load", where: "output.fault", expected: badEntry, got: null },
  load_limit_off_by_one: { op: "load", where: "output.fault", expected: badEntry, got: null },
  entry_not_checked: { op: "load", where: "output.fault", expected: badEntry, got: null },
  entry_writer_not_checked: { op: "load", where: "output.fault", expected: badEntry, got: null },
  half_a_load: { op: "load", where: "decided.head" },
  empty_load_keeps_preview: { op: "load", where: "shown.length" },
  bad_entry_first: {
    op: "load",
    where: "output.fault",
    expected: wrongPosition,
    got: badEntry,
  },
  unknown_part_ignored: { op: "strange", where: "output.fault", expected: unreadable, got: null },
  unknown_field_copied: { op: "load", where: "output: nothing unknown" },
  unknown_kept: { op: "decide", where: "output.toStore", expected: null },
  deleted_id_returns: { op: "decide", where: "output.toStore", expected: null },
  same_value_skipped: { op: "decide", where: "decided.objects[].fields[].writer.id" },
  nothing_removes_field: { op: "decide", where: "decided.objects[].fields.length" },
  half_an_edit: { op: "decide", where: "decided.objects.length" },
  replaced_from_start: {
    op: "decide",
    where: `${fields}.replaced.kind.case`,
    expected: "whole",
    got: "nothing",
  },
  preview_settles: { op: "preview", where: "decided.clients[].settled.length" },
  preview_stacks: { op: "preview", where: "shown.length" },
  read_ends_preview: { op: "preview", where: "shown.length" },
  javascript_order: { op: "decide", where: "decided.objects[].id" },
  settled_numbers_cut: {
    op: "decide",
    where: "decided.clients[].settled.length",
    got: 256,
    fixed: "one client with more settled numbers than a group has edits",
  },
  client_twice_on_page: { op: "decide", where: "pages.decided: each of clients once" },
  unknown_field_sent: { op: "decide", where: "output: nothing unknown" },
  first_page_alone_empty: {
    op: "read",
    where: "pages.shown: the same in each reading: objects.length",
    got: 0,
  },
  reading_not_restarted: {
    op: "read",
    where: "pages.confirmed: the same in each reading: objects[].id",
  },
  interrupted_read_goes_on: {
    op: "read",
    where: "output.fault",
    expected: readInterrupted,
    got: null,
  },
  page_never_ends: { op: "decide", where: "pages.decided: each of objects once" },
  page_repeats_object: { op: "decide", where: "pages.decided: each of objects once" },
};
