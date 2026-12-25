import { array, is, number, object, string } from "valibot";

import { changesIn } from "../src/damage.ts";
import type { Damage } from "../src/damage.ts";
import { changesSize, entrySize, objectSize, viewObjects } from "../src/document.ts";
import type { Failure } from "../src/failure.ts";
import { Fault, maxSize, RefusalReason } from "../src/messages.ts";
import type { Answer, Proposal, StoredChange } from "../src/messages.ts";
import type { BadTurn, InputOp, Op } from "../src/run.ts";
import { hasUnknownKind, hasUnknownPart } from "../src/unknown.ts";
import { byBytes, same, textSize } from "../src/values.ts";
import type { Part } from "../src/values.ts";
import type { NamedObject } from "../src/writers.ts";
import type { WrongAnswer } from "./fixture-core.ts";
import {
  changesOf,
  decidedAfter,
  heldSize,
  highestSettled,
  isNew,
  loadedEntries,
  namesIn,
  reasonOf,
  refusedIn,
  settledDigest,
  sizeOfGoodPart,
  storedOf,
  unlimited,
} from "./moment.ts";
import type { EditMoment, Moment } from "./moment.ts";

/** The wrong part of the output that proves this break and no other mistake. */
export interface Mismatch {
  readonly op: Op["tag"];
  /** The place without its indexes. */
  readonly where: string;
  /** Left out when any value there is this break. */
  readonly expected?: Part;
  readonly got?: Part;
  /**
   * The last step must have an input that this break answers wrongly and that a core without it
   * answers well. Else another mistake at the same place would count.
   */
  readonly when: (moment: Moment, failure: Failure) => boolean;
  /** The fixed case that shows it, when only a large one can. */
  readonly fixed?: string;
}

const someEdit =
  (test: (edit: EditMoment) => boolean): Mismatch["when"] =>
  ({ edits }) =>
    edits.some(test);

const WithEntries = object({
  entries: array(
    object({ kind: object({ value: object({ clientId: string(), number: number() }) }) }),
  ),
});

const hasEntryOf = (part: Part, { proposal: { edit } }: EditMoment): boolean =>
  is(WithEntries, part) &&
  part.entries.some(
    ({ kind: { value } }) => value.clientId === edit.clientId && value.number === edit.number,
  );

const someEntry =
  (side: "expected" | "got", test: (edit: EditMoment) => boolean): Mismatch["when"] =>
  ({ edits }, failure) =>
    edits.some((edit) => hasEntryOf(failure[side], edit) && test(edit));

const deletedIn = (proposals: ReadonlyArray<Proposal>): ReadonlyArray<string> =>
  proposals.flatMap(({ edit }) =>
    edit.changes.flatMap(({ kind }) => (kind.case === "delete" ? [kind.value.objectId] : [])),
  );

const someStored = (test: (change: StoredChange) => boolean): Mismatch["when"] =>
  someEdit((edit) => storedOf(edit).some(test));

const damagedBy =
  (...damages: ReadonlyArray<Damage>): Mismatch["when"] =>
  ({ op }) =>
    op.tag === "load" && op.afterOff === 0 && damages.includes(op.damage);

const turn =
  (...turns: ReadonlyArray<BadTurn>): Mismatch["when"] =>
  ({ op }) =>
    op.tag === "read" && turns.includes(op.turn);

const hasPreview = ({ before }: Moment): boolean =>
  !same(viewObjects(before.shown.document), viewObjects(before.confirmed.document));

const hasOpenAnswer = ({ before }: Moment, wanted: Answer["outcome"]["case"]): boolean =>
  before.open?.answers.some(({ outcome }) => outcome.case === wanted) ?? false;

const arePlain = ({ edits }: Moment): boolean =>
  edits.length > 0 &&
  edits.every(
    (edit) =>
      edit.decided.entry !== undefined &&
      edit.proposal.edit.number > highestSettled(edit) &&
      edit.proposal.oldestOpenEdit <= edit.proposal.edit.number,
  );

const isDropOfSavedOnly = ({ op, before }: Moment): boolean =>
  op.tag === "dropped" &&
  op.answer !== "forget" &&
  (before.open?.answers.every(({ outcome }) => outcome.case === "saved") ?? false);

const objectsAfter = (moment: Moment): ReadonlyArray<NamedObject> =>
  decidedAfter(moment)?.objects ?? [];

const hasStrangeField = ({ edit }: Proposal): boolean =>
  hasUnknownPart(edit) && !hasUnknownKind(edit);

const allReplacements = [
  "replaced_value",
  "replaced_content",
  "deleted_type",
  "deleted_value",
  "deleted_content",
  "deleted_field_missing",
] as const;

const isOnlyRenamed = (moment: Moment): boolean => {
  const turned = loadedEntries(moment)
    .slice(-1)
    .flatMap(changesIn)
    .flatMap(({ kind }) =>
      kind.case === "deleted" && kind.value.object.fields.length > 1 ? [kind.value.object] : [],
    )
    .at(-1)
    ?.fields.map(({ value, writer }) => ({ value, writer }));

  return turned !== undefined && same(turned, turned.toReversed());
};

const allWriters = [
  "replaced_writer_added",
  "replaced_writer_missing",
  "replaced_writer_other",
  "deleted_writer",
] as const;

const fields = "output.toStore.entries[].kind.value.changes[].kind.value";
const outcome = "output.answers[].outcome";
const atLimits = "objects and entries at their limits and 1 above";
const { badEntry, readInterrupted, unreadable, wrongHead, wrongPosition } = Fault;

const {
  editTooLarge,
  noChanges,
  numberReused,
  objectDeleted,
  objectMissing,
  objectTooLarge,
  unknownKind,
} = RefusalReason;

const strangePart = { what: "field", number: 100 };

const betweenPages = "each input between two pages";
const eachDamage = "each damage of an entry, loaded into a new core";
const lateDamage = "a damaged field at the end of a long object that is deleted";

const fitsOnlyWithout =
  (wanted: "the new name" | "wide characters") =>
  (edit: EditMoment): boolean => {
    const refused = reasonOf(edit) === objectTooLarge ? refusedIn(edit) : null;
    const kind = refused?.change.kind;

    if (kind?.case !== "create" && kind?.case !== "setField") {
      return false;
    }

    const { objectId: id } = kind.value;
    const { type = "", fields = [] } = refused?.document.objects.get(id) ?? {};
    const held = [...fields].map(([name, { value }]) => ({ name, value }));
    const added = kind.case === "create" ? kind.value : { type, fields: [kind.value.field] };
    const others = held.filter(({ name }) => name !== added.fields[0]?.name);
    const object = { id, type: added.type, fields: [...others, ...added.fields] };
    const text = JSON.stringify(object);
    const over = objectSize(object) - maxSize.canvasObject;
    const isNewName = kind.case === "setField" && others.length === held.length;
    const byName = isNewName && textSize(kind.value.field.name) >= over;
    const byCharacters = textSize(text) - text.length >= over;

    return byName !== byCharacters && byName === (wanted === "the new name");
  };

const comesBack =
  (isLoaded: boolean): Mismatch["when"] =>
  (moment, failure) =>
    someEntry("got", (edit) => {
      const kind = refusedIn(edit)?.change.kind;

      return (
        isNew(edit) &&
        reasonOf(edit) === objectDeleted &&
        kind?.case === "create" &&
        moment.loadedDeletes.has(kind.value.objectId) === isLoaded
      );
    })(moment, failure);

const keepsReading = (by: InputOp["tag"]): Mismatch => ({
  op: "interrupt",
  where: "pages.confirmed: no page after the reading has ended",
  expected: readInterrupted,
  got: "a page",
  fixed: betweenPages,
  when: ({ op }) => op.tag === "interrupt" && op.by.tag === by,
});

const loadsDamaged = (damage: Damage, fixed: string): Mismatch => ({
  op: "load",
  where: "output.fault",
  expected: badEntry,
  got: null,
  fixed,
  when: damagedBy(damage),
});

/** Taken from SPEC.md. The comment names the section that the core breaks there. */
export const mismatches: Readonly<Record<WrongAnswer, Mismatch>> = {
  one_value: {
    op: "decide",
    where: `${fields}.field.value.kind.value`,
    expected: 128,
    got: 129,
    when: someEdit(
      (edit) => storedOf(edit).length > 0 && JSON.stringify(changesOf(edit)).includes(":128"),
    ),
  },
  resend_saved_twice: {
    op: "decide",
    where: `${outcome}.case`,
    expected: "saved",
    got: "refused",
    when: someEdit(({ first, isSaved }) => first === "same digest" && isSaved),
  },
  digest_ends_only: {
    op: "decide",
    where: `${outcome}.case`,
    expected: "refused",
    got: "saved",
    when: someEdit(
      (edit) =>
        edit.first === "other digest" &&
        same(settledDigest(edit)?.slice(30), edit.proposal.edit.digest.slice(30)),
    ),
  },
  digest_ignored: {
    op: "decide",
    where: `${outcome}.case`,
    expected: "refused",
    got: "saved",
    when: someEdit(
      (edit) =>
        edit.first === "other digest" &&
        !same(settledDigest(edit)?.slice(30), edit.proposal.edit.digest.slice(30)),
    ),
  },
  highest_number_only: {
    op: "decide",
    where: `${outcome}.value.reason`,
    expected: objectMissing,
    got: numberReused,
    fixed: "a number below one already settled, for an object that is missing",
    when: someEdit((edit) => isNew(edit) && edit.proposal.edit.number < highestSettled(edit)),
  },
  reused_raises_floor: {
    op: "decide",
    where: "decided.clients[].floor",
    when: ({ edits }) =>
      edits.every(({ proposal: { edit, oldestOpenEdit } }) => oldestOpenEdit <= edit.number) &&
      edits.some(
        ({ first, floor, proposal }) => first === "other digest" && proposal.oldestOpenEdit > floor,
      ),
  },
  forgotten_is_refused: {
    op: "decide",
    where: `${outcome}.case`,
    expected: "forgotten",
    got: "refused",
    when: someEdit(({ floor, proposal }) => proposal.edit.number < floor),
  },
  floor_not_capped: {
    op: "decide",
    where: "decided.clients[].floor",
    when: ({ edits }) =>
      edits.every(
        (edit) =>
          edit.first === "same digest" ||
          (isNew(edit) && edit.proposal.edit.number > highestSettled(edit)),
      ) && edits.some(({ proposal: { edit, oldestOpenEdit } }) => oldestOpenEdit > edit.number),
  },
  refusal_leaves_early: {
    op: "stored",
    where: "output.answers.length",
    when: (moment) => hasOpenAnswer(moment, "refused"),
  },
  confirmed_too_early: {
    op: "decide",
    where: "confirmed.head",
    when: someEdit(({ decided }) => decided.entry !== undefined),
  },
  empty_decide_released: {
    op: "decide",
    where: "output.answers: at least one when released",
    expected: 1,
    got: 0,
    when: ({ op }) => op.tag === "decide" && op.proposals.length === 0,
  },
  late_head_accepted: {
    op: "stored",
    where: "output.fault",
    expected: wrongHead,
    got: null,
    when: ({ op, before }) => op.tag === "stored" && op.headOff !== 0 && before.open !== null,
  },
  forget_keeps_decided: {
    op: "dropped",
    where: "decided.head",
    when: ({ op, before }) =>
      op.tag === "dropped" && op.answer === "forget" && before.open !== null,
  },
  drop_keeps_group: {
    op: "dropped",
    where: `${outcome}.case`,
    expected: "refused",
    got: "saved",
    when: isDropOfSavedOnly,
  },
  drop_not_remembered: {
    op: "dropped",
    where: "decided.clients[].settled.length",
    when: isDropOfSavedOnly,
  },
  shared_between_cores: {
    op: "decide",
    where: `${outcome}.value.reason`,
    expected: objectMissing,
    got: objectDeleted,
    fixed: "an object that was created and deleted in a group that got lost",
    when: ({ edits: [edit, ...others] }) =>
      edit !== undefined &&
      others.length === 0 &&
      changesOf(edit).some(
        ({ kind }) =>
          kind.case !== "unknown" &&
          !edit.before.document.objects.has(kind.value.objectId) &&
          !edit.before.document.deleted.has(kind.value.objectId),
      ),
  },
  full_object_stays: {
    op: "decide",
    where: "output.toStore",
    got: null,
    fixed: atLimits,
    when: (moment, failure) =>
      someEntry("expected", ({ before, proposal }) =>
        deletedIn([proposal]).some(
          (id) =>
            heldSize(before.document, id) > maxSize.canvasObject - 1024 &&
            !moment.earlier.some((op) => "proposals" in op && deletedIn(op.proposals).includes(id)),
        ),
      )(moment, failure),
  },
  entry_limit_off_by_one: {
    op: "decide",
    where: "output.toStore",
    got: null,
    fixed: atLimits,
    when: someEntry("expected", (edit) => changesSize(storedOf(edit)) === maxSize.entry),
  },
  thousand_changes_refused: {
    op: "decide",
    where: "output.toStore",
    got: null,
    fixed: "as many changes as an edit can have",
    when: someEntry("expected", (edit) => storedOf(edit).length >= 1000),
  },
  size_before_changes: {
    op: "decide",
    where: `${outcome}.value.reason`,
    expected: objectMissing,
    got: editTooLarge,
    fixed: "repeated writes, one below and one above the entry limit",
    when: someEdit(
      (edit) => sizeOfGoodPart(edit) > maxSize.entry && reasonOf(edit) === objectMissing,
    ),
  },
  characters_not_bytes: {
    op: "decide",
    where: "output.toStore",
    expected: null,
    when: someEntry("got", fitsOnlyWithout("wide characters")),
  },
  names_have_no_size: {
    op: "decide",
    where: "output.toStore",
    expected: null,
    fixed: "an entry of writes 1 above the limit",
    when: someEntry("got", (edit) => {
      const all = unlimited(edit);

      return (
        all !== null &&
        changesSize(all) > maxSize.entry &&
        changesSize(all) - namesIn(all) <= maxSize.entry
      );
    }),
  },
  full_entry_not_loaded: {
    op: "restart",
    where: "output.fault",
    expected: null,
    got: badEntry,
    fixed: atLimits,
    when: (moment) => loadedEntries(moment).some((entry) => entrySize(entry) === maxSize.entry),
  },
  limits_not_loaded: {
    op: "load",
    where: "output.fault",
    expected: badEntry,
    got: null,
    when: damagedBy("far_above_entry_limit"),
  },
  load_limit_off_by_one: {
    op: "load",
    where: "output.fault",
    expected: badEntry,
    got: null,
    when: damagedBy("above_entry_limit"),
  },
  entry_not_checked: {
    op: "load",
    where: "output.fault",
    expected: badEntry,
    got: null,
    when: (moment, failure) =>
      damagedBy(...allReplacements)(moment, failure) ||
      (damagedBy("deleted_order")(moment, failure) && !isOnlyRenamed(moment)),
  },
  entry_writer_not_checked: {
    op: "load",
    where: "output.fault",
    expected: badEntry,
    got: null,
    when: damagedBy(...allWriters),
  },
  half_a_load: {
    op: "load",
    where: "decided.head",
    when: ({ op }) => op.tag === "load" && op.damage !== "none",
  },
  empty_load_keeps_preview: {
    op: "load",
    where: "shown.length",
    when: (moment) =>
      moment.inputs.some(
        ({ sent: { kind } }) => kind?.case === "load" && kind.value.entries.length === 0,
      ) && hasPreview(moment),
  },
  bad_entry_first: {
    op: "load",
    where: "output.fault",
    expected: wrongPosition,
    got: badEntry,
    when: ({ op }) => op.tag === "load" && op.afterOff !== 0 && op.damage !== "none",
  },
  unknown_part_ignored: {
    op: "strange",
    where: "output.fault",
    expected: unreadable,
    got: null,
    when: ({ op }) => op.tag === "strange" && op.what.startsWith("unknown_in_"),
  },
  unknown_field_copied: {
    op: "decide",
    where: "output.toStore.entries[]: nothing unknown",
    got: strangePart,
    when: (moment) =>
      moment.earlier.some(
        (op) => op.tag === "load" && /^unknown_(?:inner_)?field$/u.test(op.damage),
      ) && moment.edits.some((edit) => storedOf(edit).length > 0),
  },
  unknown_field_passed_on: {
    op: "stored",
    where: "output.released.toSend.entries[]: nothing unknown",
    got: strangePart,
    when: ({ before }) => before.open !== null,
  },
  unknown_kept: {
    op: "decide",
    where: "output.toStore",
    expected: null,
    when: someEntry("got", (edit) => isNew(edit) && hasStrangeField(edit.proposal)),
  },
  deleted_id_returns: {
    op: "decide",
    where: "output.toStore",
    expected: null,
    fixed: "a deleted id that is created again",
    when: comesBack(false),
  },
  loaded_id_returns: {
    op: "decide",
    where: "output.toStore",
    expected: null,
    fixed: "a deleted id that is created again",
    when: comesBack(true),
  },
  deleted_id_loaded: loadsDamaged("created_deleted_id", "a deleted id that is created again"),
  same_value_skipped: {
    op: "decide",
    where: "decided.objects[].fields[].writer.id",
    when: someStored(
      ({ kind }) => kind.case === "fieldSet" && same(kind.value.field.value, kind.value.replaced),
    ),
  },
  nothing_removes_field: {
    op: "decide",
    where: "decided.objects[].fields.length",
    when: someStored(
      ({ kind }) => kind.case === "fieldSet" && kind.value.field.value.kind.case === "nothing",
    ),
  },
  half_an_edit: {
    op: "decide",
    where: "decided.objects.length",
    when: someEdit((edit) => isNew(edit) && reasonOf(edit) !== null && sizeOfGoodPart(edit) > 1024),
  },
  replaced_from_start: {
    op: "decide",
    where: `${fields}.replaced.kind.case`,
    expected: "whole",
    got: "nothing",
    when: someEdit((edit) =>
      storedOf(edit).some(({ kind }, at) => {
        if (kind.case !== "fieldSet" || at === 0) {
          return false;
        }

        const { objectId, field } = kind.value;
        const start = edit.before.document.objects.get(objectId)?.fields.get(field.name);

        return !same(start?.value, kind.value.replaced);
      }),
    ),
  },
  preview_settles: {
    op: "preview",
    where: "decided.clients[].settled.length",
    when: someEdit((edit) => isNew(edit) && reasonOf(edit) !== null),
  },
  preview_stacks: {
    op: "preview",
    where: "shown.length",
    when: (moment, { expected, got }) =>
      hasPreview(moment) && arePlain(moment) && Number(got) > Number(expected),
  },
  read_ends_preview: {
    op: "preview",
    where: "shown.length",
    when: (moment, { got }) =>
      !hasPreview(moment) &&
      arePlain(moment) &&
      got === viewObjects(moment.before.confirmed.document).length,
  },
  javascript_order: {
    op: "decide",
    where: "decided.objects[].id",
    when: (moment) => {
      const ids = objectsAfter(moment).map(({ id }) => id);

      return !same(ids.toSorted(), ids.toSorted(byBytes));
    },
  },
  settled_numbers_cut: {
    op: "decide",
    where: "decided.clients[].settled.length",
    got: 256,
    fixed: "one client with more settled numbers than a group has edits",
    when: (moment) =>
      decidedAfter(moment)?.clients.some(({ settled }) => settled.length > 256) ?? false,
  },
  client_twice_on_page: {
    op: "decide",
    where: "pages.decided: each of clients once",
    when: (moment) =>
      decidedAfter(moment)?.clients.some(({ settled }) => settled.length > 2) ?? false,
  },
  floor_lost_on_split: {
    op: "decide",
    where: "pages.decided: the same floor when a client goes on",
    expected: 1,
    when: (moment) =>
      decidedAfter(moment)?.clients.some(({ floor, settled }) => floor > 1 && settled.length > 2) ??
      false,
  },
  unknown_field_sent: {
    op: "decide",
    where: "output: nothing unknown",
    got: strangePart,
    when: () => true,
  },
  first_page_alone_empty: {
    op: "read",
    where: "pages.shown: the same in each reading: length",
    got: 1,
    when: ({ op, before }) =>
      op.tag === "read" && op.turn !== "no_start" && before.shown.document.objects.size > 0,
  },
  first_page_alone_skips: {
    op: "read",
    where: "pages.confirmed: the same in each reading: [].object",
    when: turn("started_again"),
  },
  reading_not_restarted: {
    op: "read",
    where: "pages.shown: the same in each reading: length",
    expected: 1,
    fixed: "a short copy read before a long one has ended",
    when: turn("other_started"),
  },
  interrupted_read_goes_on: {
    op: "read",
    where: "output.fault",
    expected: readInterrupted,
    got: null,
    when: turn("interrupted"),
  },
  page_never_ends: {
    op: "decide",
    where: "pages.decided: each of objects once",
    when: (moment, { got }) => got === objectsAfter(moment)[0]?.id,
  },
  page_repeats_object: {
    op: "decide",
    where: "pages.decided: each of objects once",
    when: (moment, { got }) =>
      objectsAfter(moment).length > 3 && got !== objectsAfter(moment)[0]?.id,
  },
  decide_keeps_reading: keepsReading("decide"),
  preview_keeps_reading: keepsReading("preview"),
  load_keeps_reading: keepsReading("load"),
  stored_keeps_reading: keepsReading("stored"),
  dropped_keeps_reading: keepsReading("dropped"),
  undecodable_keeps_reading: {
    ...keepsReading("strange"),
    when: ({ op }) =>
      op.tag === "interrupt" && op.by.tag === "strange" && op.by.what === "cut_short",
  },
  wrong_page_keeps_reading: {
    op: "read",
    where: "output.fault",
    expected: readInterrupted,
    got: null,
    fixed: betweenPages,
    when: turn("after_a_wrong_page"),
  },
  same_page_twice: {
    op: "read",
    where: "output.fault",
    expected: readInterrupted,
    got: null,
    fixed: betweenPages,
    when: turn("page_again"),
  },
  deleted_id_lost: {
    op: "decide",
    where: "decided.deletedIds.length",
    when: (_, { expected, got }) => Number(got) < Number(expected),
  },
  late_name_not_checked: loadsDamaged("last_field_renamed", eachDamage),
  added_field_not_checked: loadsDamaged("last_field_added", eachDamage),
  late_value_not_checked: loadsDamaged("last_field_content", lateDamage),
  new_name_has_no_size: {
    op: "decide",
    where: "output.toStore",
    expected: null,
    fixed: "a new field that fills an object, and one that is 1 above",
    when: someEntry("got", fitsOnlyWithout("the new name")),
  },
  no_changes_before_unknown: {
    op: "decide",
    where: `${outcome}.value.reason`,
    expected: unknownKind,
    got: noChanges,
    fixed: "an unknown part in each place of an edit",
    when: someEdit((edit) => changesOf(edit).length === 0 && hasUnknownPart(edit.proposal.edit)),
  },
};

/**
 * A break that is larger than another one breaks its rule too, and then an input can show both.
 * Every other pair must be told apart.
 */
export const alsoBreaks: Partial<Record<WrongAnswer, ReadonlyArray<WrongAnswer>>> = {
  digest_ignored: ["digest_ends_only", "reused_raises_floor"],
  digest_ends_only: ["reused_raises_floor"],
  limits_not_loaded: ["load_limit_off_by_one"],
  entry_not_checked: ["entry_writer_not_checked"],
  shared_between_cores: ["read_ends_preview"],
  deleted_id_returns: ["loaded_id_returns"],
};
