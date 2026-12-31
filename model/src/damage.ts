import { objectSize } from "./document.ts";
import { undoLimit } from "./runs.ts";
import type { Size } from "./runs.ts";
import { sizeOfUndo } from "./undo.ts";
import {
  decodeEntry,
  encodeEntry,
  KeptReason,
  lastNumber,
  maxSize,
  valueLimit,
} from "./messages.ts";
import type {
  Author,
  Deleted,
  Entry,
  FieldBack,
  Kept,
  Returned,
  StoredChange,
  StoredField,
  UndoneObject,
  Value,
} from "./messages.ts";
import { damageTree, isTreeDamage, treeDamages } from "./damage-tree.ts";
import { atTop, zero } from "./placing.ts";
import { badFrames, entryWith, isBadFrame, isWriter0, withWriter0, writers0 } from "./raw.ts";
import type { BadFrame, Writer0 } from "./raw.ts";
import { byBytes, nothing, valueOf } from "./values.ts";
import { renumber, sameAuthor, usesOf } from "./writers.ts";

/** Field 100 of the schema's messages, which no version has. */
export const strangeField = new Uint8Array([0xa0, 0x06, 0x01]);

const wholeEntry = [
  "no_changes",
  "number_twice",
  "floor_one_lower",
  "floor_above_number",
  "number_below_floor",
  "cut_short",
  "unknown_field",
  "above_entry_limit",
  "far_above_entry_limit",
] as const;

const oneChange = [
  "unknown_change",
  "unknown_inner_field",
  "unknown_value",
  "replaced_value",
  "replaced_content",
  "replaced_writer_added",
  "replaced_writer_missing",
  "replaced_writer_other",
  "deleted_type",
  "deleted_value",
  "deleted_content",
  "deleted_writer",
  "deleted_order",
  "deleted_field_missing",
  "created_field_twice",
  "above_object_limit",
] as const;

/** What is only wrong in the frame around the changes, or in the list of writers. */
export const frameDamages = [
  "format_5",
  "format_7",
  "unknown_entry",
  "author_other",
  "author_twice",
  "no_writers",
  "writer_unused",
  "writer_missing",
  "writer_twice",
  "writers_swapped",
  "replaced_writer_listed",
  "deleted_writer_listed",
  "writer_other_run",
  "writer_other_person",
  ...badFrames,
] as const;

/** What is only wrong in an entry of a run: its start, its end, its undo, or an edit in it. */
export const runDamages = [
  "acting_run_other",
  "acting_agent_other",
  "acting_person_other",
  "acting_run_of_before",
  "start_by_hand",
  "start_at_another_place",
  "target_run_missing",
  "target_run_of_before",
  "end_reason_unknown",
  "end_writer_more",
  "undo_line_added",
  "undo_line_twice",
  "undo_line_empty",
  "undo_lines_swapped",
  "undo_line_of_nothing",
  "undo_line_as_deleted",
  "undo_deleted_with_back",
  "undo_deleted_with_kept",
  "undo_deleted_with_place",
  "undo_deleted_reason",
  "undo_deleted_reason_unknown",
  "undo_deleted_held",
  "undo_deleted_writer",
  "undo_back_swapped",
  "undo_back_twice",
  "undo_back_missing_field",
  "undo_back_of_another",
  "undo_back_without_writer",
  "undo_back_without_value",
  "undo_kept_swapped",
  "undo_kept_twice",
  "undo_kept_missing_field",
  "undo_kept_of_the_run",
  "undo_kept_deleted",
  "undo_kept_blocked",
  "undo_kept_in_use",
  "undo_kept_reason_unknown",
  "undo_kept_changed_as_held",
  "undo_kept_held_as_changed",
  "undo_kept_writer_other",
  "undo_kept_without_writer",
  "undo_in_back_and_kept",
  "undo_place_with_a_mark",
  "undo_place_without_writer",
  "undo_place_of_another",
  "undo_place_nowhere",
  "undo_place_in_itself",
  "undo_place_writer_alone",
  "undo_place_mark_object_full",
  "undo_place_mark_unknown",
  "undo_place_mark_writer_other",
  "undo_place_changed_as_blocked",
  "undo_place_blocked_as_changed",
  "undo_point_with_a_mark",
  "undo_point_without_writer",
  "undo_point_of_another",
  "undo_point_writer_alone",
  "undo_point_mark_object_full",
  "undo_point_mark_unknown",
  "undo_point_changed_as_blocked",
  "undo_point_blocked_as_changed",
  "undo_object_and_field_stay",
  "undo_object_and_place_stay",
  "undo_object_changed",
  "undo_object_as_held",
  "undo_object_writer_other",
  "undo_object_writer_alone",
  "undo_removed_and_more",
  "undo_removed_with_a_writer",
  "undo_removed_of_another",
  "undo_removed_with_a_child",
  "undo_removed_never_there",
  "undo_returned_swapped",
  "undo_returned_twice",
  "undo_returned_still_there",
  "undo_returned_of_another",
  "undo_returned_nowhere",
  "undo_returned_with_back",
  "undo_returned_with_place",
  "undo_returned_as_deleted",
  "undo_returned_and_removed",
  "undo_returned_fields_swapped",
  "undo_returned_field_twice",
  "undo_returned_too_large",
  "undo_run_listed",
  "undo_writer_twice",
  "undo_kept_writers_first",
  "undo_above_object_limit",
  "undo_one_byte_too_many",
  "run_above_its_limits",
] as const;

/** These are taken as they are stored, because the core does not check more about an undo. */
export const runsAsStored = [
  "undo_with_all_bytes",
  "undo_with_all_items",
  "undo_earlier_value",
  "undo_back_absent",
  "undo_earlier_writer_other",
  "undo_earlier_writer_of_run",
  "undo_line_missing",
  "undo_kept_missing",
  "undo_back_as_held",
  "undo_back_to_the_run",
  "undo_place_with_another_key",
  "undo_point_elsewhere",
  "undo_returned_missing",
  "undo_returned_elsewhere",
  "undo_returned_clamped",
  "undo_unknown_inner_field",
] as const;

export const lateDamages = [
  "last_field_content",
  "last_field_renamed",
  "last_field_added",
] as const;

/** The generator takes only these and the ones of the frame. */
export const generatedDamages = ["none", ...wholeEntry, ...oneChange] as const;

export const damages = [
  ...generatedDamages,
  ...frameDamages,
  ...treeDamages,
  ...writers0,
  ...lateDamages,
  ...runDamages,
  ...runsAsStored,
  "created_deleted_id",
] as const;

export type Damage = (typeof damages)[number];

type ChangeDamage = (typeof oneChange | typeof lateDamages)[number];

type RunDamage = (typeof runDamages | typeof runsAsStored)[number];

type FrameDamage = Exclude<(typeof frameDamages)[number], BadFrame>;

/** The log is what comes before the entries. An undo can be about a run that started there. */
export const damage = (
  entries: ReadonlyArray<Entry>,
  kind: Damage,
  log: ReadonlyArray<Uint8Array> = [],
): ReadonlyArray<Uint8Array> => {
  const last = entries.at(-1);

  if (!last) {
    return [];
  }

  const before = entries.slice(0, -1);

  const bytes = damagedBytes(last, { before, log }, kind);

  return [...before.map(encoded), kind === "cut_short" ? bytes.slice(0, -1) : bytes];
};

interface Earlier {
  readonly before: ReadonlyArray<Entry>;
  readonly log: ReadonlyArray<Uint8Array>;
}

const damagedBytes = (entry: Entry, earlier: Earlier, kind: Damage): Uint8Array => {
  if (isBadFrame(kind)) {
    return entryWith(encoded(entry), kind);
  }

  return isWriter0(kind)
    ? withWriter0(encoded(entry), kind)
    : encoded(damageEntry(entry, earlier, kind));
};

const nobody: Author = { id: "nobody" };

export const changesIn = ({ kind }: Entry): ReadonlyArray<StoredChange> =>
  kind.case === "edit" ? kind.value.changes : [];

const withChanges = (
  entry: Entry,
  changes: ReadonlyArray<StoredChange>,
  writers: ReadonlyArray<Author> = [...entry.writers, nobody],
): Entry => {
  const { kind } = entry;

  if (kind.case !== "edit") {
    return entry;
  }

  const places = new Map([[1, 1]]);

  const placeOf = (writer: number): number => {
    if (writer === 0) {
      return 0;
    }

    const place = places.get(writer) ?? places.size + 1;
    places.set(writer, place);

    return place;
  };

  const value = { ...kind.value, changes: changes.map((change) => renumber(change, placeOf)) };

  return {
    ...entry,
    writers: [...places.keys()].flatMap((writer) => writers[writer - 1] ?? []),
    kind: { case: "edit", value },
  };
};

const twice = (entry: Entry, writer: number | undefined): Entry => {
  const author = entry.writers[(writer ?? 0) - 1];
  const changes = changesIn(entry);
  const last = usesOf(changes).lastIndexOf(writer ?? -1);

  if (!author || last === -1) {
    return entry;
  }

  let at = -1;

  const next = changes.map((change) =>
    renumber(change, (number) => {
      at += 1;

      return at === last ? entry.writers.length + 1 : number;
    }),
  );

  return withChanges(entry, next, [...entry.writers, author]);
};

const withSecondWriter = (entry: Entry, kind: "fieldSet" | "deleted"): Entry => {
  const changes = changesIn(entry);

  const at = changes.findLastIndex(
    (change) => change.kind.case === kind && usesOf([change]).includes(1),
  );

  const change = changes[at];

  if (!change || entry.writers.length < 2) {
    return entry;
  }

  let left = usesOf([change]).lastIndexOf(1);

  const other = renumber(change, (writer) => {
    left -= 1;

    return left === -1 ? 2 : writer;
  });

  return withChanges(entry, changes.with(at, other));
};

const withOtherAgent = (
  entry: Entry,
  other: (agent: NonNullable<Author["agent"]>) => NonNullable<Author["agent"]>,
): Entry => {
  const at = entry.writers.findLastIndex(({ agent }, index) => index > 0 && agent !== undefined);
  const writer = entry.writers[at];

  return writer?.agent
    ? { ...entry, writers: entry.writers.with(at, { ...writer, agent: other(writer.agent) }) }
    : entry;
};

const swap = (writer: number): number => (writer === 2 ? 3 : writer === 3 ? 2 : writer);

const damageFrame = (entry: Entry, kind: FrameDamage): Entry => {
  const { writers } = entry;

  switch (kind) {
    case "format_5":
      return { ...entry, format: 5 };
    case "format_7":
      return { ...entry, format: 7 };
    case "unknown_entry":
      return { ...entry, kind: { case: "unknown" }, unknown: strangeField };
    case "author_other":
      return { ...entry, writers: writers.with(0, nobody) };
    case "author_twice":
      return twice(entry, 1);
    case "no_writers":
      return { ...entry, writers: [] };
    case "writer_unused":
      return { ...entry, writers: [...writers, nobody] };
    case "writer_missing":
      return { ...entry, writers: writers.slice(0, -1) };
    case "writer_twice": {
      const uses = usesOf(changesIn(entry)).filter((writer) => writer > 1);

      return twice(
        entry,
        uses.findLast((writer, at) => uses.indexOf(writer) < at),
      );
    }

    case "writers_swapped": {
      const [author, second, third, ...rest] = writers;

      if (!author || !second || !third || entry.kind.case !== "edit") {
        return entry;
      }

      const changes = changesIn(entry).map((change) => renumber(change, swap));

      return {
        ...entry,
        writers: [author, third, second, ...rest],
        kind: { case: "edit", value: { ...entry.kind.value, changes } },
      };
    }

    case "replaced_writer_listed":
      return withSecondWriter(entry, "fieldSet");
    case "deleted_writer_listed":
      return withSecondWriter(entry, "deleted");
    case "writer_other_run":
      return withOtherAgent(entry, (agent) => ({ ...agent, run: agent.run === 5 ? 6 : 5 }));
    case "writer_other_person":
      return withOtherAgent(entry, (agent) => ({ ...agent, personId: nobody.id }));
  }
};

const isFrameDamage = (kind: Damage): kind is FrameDamage =>
  !isBadFrame(kind) && frameDamages.some((name) => name === kind);

const isRunDamage = (kind: Damage): kind is RunDamage =>
  [...runDamages, ...runsAsStored].some((name) => name === kind);

const damageEntry = (
  entry: Entry,
  earlier: Earlier,
  kind: Exclude<Damage, BadFrame | Writer0>,
): Entry => {
  const before = earlier.before.at(-1);

  if (isRunDamage(kind)) {
    return damageRun(entry, earlier, kind);
  }

  if (isFrameDamage(kind)) {
    return damageFrame(entry, kind);
  }

  if (isTreeDamage(kind)) {
    const changes = damageTree(changesIn(entry), kind, entry.writers.length + 1);

    return changes ? withChanges(entry, changes) : entry;
  }

  switch (kind) {
    case "none":
    case "cut_short":
      return entry;
    case "no_changes":
      return withChanges(entry, []);
    case "number_twice":
      return withNumberOf(entry, before);
    case "floor_one_lower":
      return withNumbers(entry, ({ oldestOpenEdit }) => ({
        oldestOpenEdit: Math.max(1, oldestOpenEdit - 1),
      }));
    case "floor_above_number":
      return withNumbers(entry, ({ number }) => ({
        oldestOpenEdit: Math.min(number + 1, lastNumber),
      }));
    case "number_below_floor":
      return withNumbers(entry, ({ number, oldestOpenEdit }) =>
        oldestOpenEdit === 1
          ? { number, oldestOpenEdit }
          : { number: oldestOpenEdit - 1, oldestOpenEdit: oldestOpenEdit - 1 },
      );
    case "created_deleted_id":
      return createDeleted(entry, before);
    case "unknown_field":
      return { ...entry, unknown: strangeField };
    case "above_entry_limit":
      return withChanges(entry, createsAboveTheLimit());
    case "far_above_entry_limit":
      return withChanges(entry, [...createsAboveTheLimit(), createOf("n5", 2000)]);
    case "unknown_inner_field":
      return withUnknownParts(entry);
    default: {
      const changes = changesIn(entry);
      const other = entry.writers.length + 1;
      const at = changes.findLastIndex((change) => damageChange(change, kind, other) !== null);
      const damaged = changes[at] && damageChange(changes[at], kind, other);

      return damaged ? withChanges(entry, changes.with(at, damaged)) : entry;
    }
  }
};

const runOf = ({ kind, writers }: Entry): number | undefined =>
  kind.case === "runEnded" || kind.case === "undo" ? kind.value.run : writers[0]?.agent?.run;

const withTarget = (entry: Entry, run: number): Entry => {
  const { kind } = entry;

  if (kind.case === "runEnded") {
    return { ...entry, kind: { case: "runEnded", value: { ...kind.value, run } } };
  }

  return kind.case === "undo"
    ? { ...entry, kind: { case: "undo", value: { ...kind.value, run } } }
    : entry;
};

const withAuthor = (
  entry: Entry,
  change: Partial<Author>,
  run: Partial<Author["agent"]>,
): Entry => {
  const [author] = entry.writers;

  return author?.agent
    ? {
        ...entry,
        writers: entry.writers.with(0, {
          ...author,
          ...change,
          agent: { ...author.agent, ...run },
        }),
      }
    : entry;
};

const damageRun = (entry: Entry, earlier: Earlier, kind: RunDamage): Entry => {
  const { before } = earlier;
  const { writers } = entry;
  const [author] = writers;
  const other = before.map(runOf).findLast((run) => run !== undefined);

  switch (kind) {
    case "acting_run_other":
      return withAuthor(entry, {}, { run: (author?.agent?.run ?? 0) + 2 ** 32 });
    case "acting_agent_other":
      return withAuthor(entry, { id: nobody.id }, {});
    case "acting_person_other":
      return withAuthor(entry, {}, { personId: nobody.id });
    case "acting_run_of_before":
      return other === undefined ? entry : withAuthor(entry, {}, { run: other });
    case "start_by_hand":
      return entry.kind.case === "runStarted" && author
        ? { ...entry, writers: [{ id: author.id }] }
        : entry;
    case "start_at_another_place":
      return entry.kind.case === "runStarted"
        ? withAuthor(entry, {}, { run: (author?.agent?.run ?? 0) + 1 })
        : entry;
    case "target_run_missing":
      return withTarget(entry, (runOf(entry) ?? 0) + 2 ** 32);
    case "target_run_of_before":
      return other === undefined ? entry : withTarget(entry, other);
    case "end_reason_unknown":
      return entry.kind.case === "runEnded"
        ? { ...entry, kind: { case: "runEnded", value: { ...entry.kind.value, reason: 4 } } }
        : entry;
    case "end_writer_more":
      return entry.kind.case === "runEnded" ? { ...entry, writers: [...writers, nobody] } : entry;
    case "run_above_its_limits":
      return inTheFirstRun(entry, earlier);
    default:
      return damageUndo(entry, earlier, kind);
  }
};

type UndoDamage = Extract<RunDamage, `undo_${string}`>;

interface More {
  readonly used?: ReadonlyArray<number>;
  readonly returned?: ReadonlyArray<Returned>;
}

const withLines = (
  entry: Entry,
  objects: ReadonlyArray<UndoneObject>,
  writers: ReadonlyArray<Author>,
  { used = [], returned }: More = {},
): Entry => {
  const { kind } = entry;

  if (kind.case !== "undo") {
    return entry;
  }

  const places = new Map([[1, 1]]);

  const placeOf = (writer: number): number => {
    const place = places.get(writer) ?? places.size + 1;

    if (writer !== 0) {
      places.set(writer, place);
    }

    return writer === 0 ? 0 : place;
  };

  used.forEach(placeOf);

  const lines = objects.map((line): UndoneObject => ({
    ...line,
    placeWriter: placeOf(line.placeWriter),
    pointWriter: placeOf(line.pointWriter),
    back: line.back.map((one) => ({ ...one, writer: placeOf(one.writer) })),
    keptFields: line.keptFields.map((one) => ({ ...one, writer: placeOf(one.writer) })),
    objectWriter: placeOf(line.objectWriter),
  }));

  const again = (returned ?? kind.value.returned).map(({ object, ...marks }) => ({
    ...marks,
    object: {
      ...object,
      fields: object.fields.map((one) => ({ ...one, writer: placeOf(one.writer) })),
      placeWriter: placeOf(object.placeWriter),
      pointWriter: placeOf(object.pointWriter),
    },
  }));

  return {
    ...entry,
    writers: [...places.keys()].flatMap((writer) => writers[writer - 1] ?? []),
    kind: { case: "undo", value: { ...kind.value, objects: lines, returned: again } },
  };
};

const swapped = <T>([first, second, ...rest]: ReadonlyArray<T>): ReadonlyArray<T> | null =>
  first && second ? [second, first, ...rest] : null;

const startOf = (run: number, { before, log }: Earlier): Entry | undefined => {
  const is = (one: Entry): boolean => one.kind.case === "runStarted" && runOf(one) === run;
  const near = before.find(is);

  for (const bytes of near ? [] : log) {
    const entry = decodeEntry(bytes);

    if (entry.ok && is(entry.value)) {
      return entry.value;
    }
  }

  return near;
};

const otherStartOf = (run: number, { before, log }: Earlier): Entry | undefined => {
  const isOther = (one: Entry): boolean => one.kind.case === "runStarted" && runOf(one) !== run;

  const near = before.findLast(isOther);

  if (near) {
    return near;
  }

  for (const bytes of log) {
    const entry = decodeEntry(bytes);

    if (entry.ok && isOther(entry.value)) {
      return entry.value;
    }
  }

  return undefined;
};

const sameWriter = (a: Author, b: Author): boolean =>
  a.id === b.id && a.agent?.run === b.agent?.run && a.agent?.personId === b.agent?.personId;

const damageUndo = (entry: Entry, earlier: Earlier, kind: UndoDamage): Entry => {
  if (entry.kind.case !== "undo") {
    return entry;
  }

  const { run, objects, returned } = entry.kind.value;
  const start = startOf(run, earlier);
  const writers = [...entry.writers, nobody, ...(start?.writers ?? [])];
  const stranger = entry.writers.length + 1;

  const listed = entry.writers.findIndex(
    (one) => start?.writers[0] !== undefined && sameAuthor(one, start.writers[0]),
  );

  const ofTheRun = listed < 0 ? stranger + 1 : listed + 1;

  const lines = (next: ReadonlyArray<UndoneObject> | null, more?: More): Entry =>
    next ? withLines(entry, next, writers, more) : entry;

  const line = (change: (one: UndoneObject) => Partial<UndoneObject> | null): Entry => {
    const at = objects.findIndex((one) => change(one) !== null);
    const found = objects[at];
    const next = found && change(found);

    return next ? lines(objects.with(at, { ...found, ...next })) : entry;
  };

  const back = (change: (one: FieldBack) => Partial<FieldBack> | null): Entry =>
    line(({ back: all }) => {
      const at = all.findIndex((one) => change(one) !== null);
      const found = all[at];
      const next = found && change(found);

      return next ? { back: all.with(at, { ...found, ...next }) } : null;
    });

  const kept = (change: (one: Kept) => Partial<Kept> | null): Entry =>
    line(({ keptFields: all }) => {
      const at = all.findIndex((one) => change(one) !== null);
      const found = all[at];
      const next = found && change(found);

      return next ? { keptFields: all.with(at, { ...found, ...next }) } : null;
    });

  const { deleted: isDeleted, inUse, blocked, objectFull, held } = KeptReason;
  const isGone = ({ objectStays }: UndoneObject): boolean => objectStays === isDeleted;

  const deleted = (next: Partial<UndoneObject>): Entry =>
    line((one) => (isGone(one) ? next : null));

  const used = (next: Partial<UndoneObject>): Entry =>
    line((one) => (one.objectStays === inUse ? next : null));

  const removed = (next: Partial<UndoneObject>): Entry =>
    line((one) => (one.removed ? next : null));

  const givenPlace = (next: (one: UndoneObject) => Partial<UndoneObject>): Entry =>
    line((one) => (one.place && one.placeStays === 0 ? next(one) : null));

  const givenPoint = (next: Partial<UndoneObject>): Entry =>
    line((one) => (one.point && one.pointStays === 0 ? next : null));

  const markedPlace = (reason: KeptReason, next: Partial<UndoneObject>): Entry =>
    line((one) => (one.placeStays === reason && !one.place ? next : null));

  const markedPoint = (reason: KeptReason, next: Partial<UndoneObject>): Entry =>
    line((one) => (one.pointStays === reason && !one.point ? next : null));

  const isFree = (one: UndoneObject): boolean => !isGone(one) && !one.removed;

  const changed = { reason: KeptReason.changed, writer: stranger };
  const added: FieldBack = { name: "~", writer: 0 };

  const cameBack = (next: ReadonlyArray<Returned> | null): Entry =>
    next ? lines(objects, { returned: next }) : entry;

  const [firstBack, ...otherBacks] = returned;

  const returnedAs = (object: Partial<Returned["object"]>): Entry =>
    cameBack(
      firstBack
        ? [{ ...firstBack, object: { ...firstBack.object, ...object } }, ...otherBacks]
        : null,
    );

  const withLine = (id: string, next: Partial<UndoneObject>): Entry =>
    lines(
      [
        ...objects.filter(({ objectId }) => objectId !== id),
        { ...noLine, objectId: id, ...next },
      ].toSorted((a, b) => byBytes(a.objectId, b.objectId)),
    );

  const firstReturned = (next: Partial<UndoneObject>): Entry =>
    firstBack ? withLine(firstBack.object.id, next) : entry;

  const firstKeptAs = (reason: KeptReason): Entry =>
    start
      ? line(({ back: [one, ...rest], keptFields, objectStays }) =>
          one && keptFields.length === 0 && objectStays === 0
            ? { back: rest, keptFields: [{ field: one.name, reason, writer: ofTheRun }] }
            : null,
        )
      : entry;

  switch (kind) {
    case "undo_line_added":
      return withLine("~~~", { objectStays: isDeleted });
    case "undo_line_twice":
      return lines(objects.flatMap((one, at) => (at === 0 ? [one, one] : [one])));
    case "undo_line_empty":
      return line((one) => (isFree(one) ? { ...noLine, objectId: one.objectId } : null));
    case "undo_lines_swapped":
      return lines(swapped(objects));
    case "undo_line_of_nothing":
      return withLine("~~~", { keptFields: [{ field: "x", ...changed }] });
    case "undo_line_as_deleted":
      return line((one) =>
        isFree(one) ? { ...noLine, objectId: one.objectId, objectStays: isDeleted } : null,
      );
    case "undo_line_missing":
      return lines(objects.length > 1 ? objects.slice(0, -1) : null);
    case "undo_deleted_with_back":
      return deleted({ back: [added] });
    case "undo_deleted_with_kept":
      return deleted({ keptFields: [{ field: "m", ...changed }] });
    case "undo_deleted_with_place":
      return deleted({ place: atTop.place, placeWriter: 1 });
    case "undo_deleted_reason":
      return deleted({ objectStays: KeptReason.changed });
    case "undo_deleted_reason_unknown":
      return deleted({ objectStays: 7 });
    case "undo_deleted_held":
      return deleted({ objectStays: held });
    case "undo_deleted_writer":
      return deleted({ objectWriter: 1 });
    case "undo_back_swapped":
      return line((one) => {
        const next = swapped(one.back);

        return next && { back: next };
      });
    case "undo_back_twice":
      return line((one) => (one.back[0] ? { back: [one.back[0], ...one.back] } : null));
    case "undo_back_missing_field":
      return line((one) => (one.back.length > 0 ? { back: [...one.back, added] } : null));
    case "undo_back_of_another":
      return line(({ back: all, keptFields: [one, ...rest] }) =>
        one && all.length === 0
          ? { back: [{ ...added, name: one.field }], keptFields: rest }
          : null,
      );
    case "undo_back_without_writer":
      return back(({ writer }) => (writer === 0 ? null : { writer: 0 }));
    case "undo_back_without_value":
      return line(({ back: all }) => {
        const at = all.findIndex(({ value }) => value !== undefined);
        const found = all[at];

        return found ? { back: all.with(at, { name: found.name, writer: found.writer }) } : null;
      });
    case "undo_back_to_the_run":
      return start ? back(({ value }) => (value ? { writer: ofTheRun } : null)) : entry;
    case "undo_earlier_value":
      return back(({ value }) => (value ? { value: otherValue(value) } : null));
    case "undo_back_absent":
      return line(({ back: all }) => {
        const at = all.findIndex(({ value }) => value !== undefined);
        const found = all[at];

        return found ? { back: all.with(at, { name: found.name, writer: 0 }) } : null;
      });
    case "undo_earlier_writer_other": {
      const at = objects.findIndex(({ back: all }) =>
        all.some(
          ({ value, writer }) =>
            value !== undefined && writer > 0 && entry.writers[writer - 1]?.agent !== undefined,
        ),
      );

      const found = objects[at];

      const part = found?.back.find(
        ({ value, writer }) =>
          value !== undefined && writer > 0 && entry.writers[writer - 1]?.agent !== undefined,
      );

      const author = part && entry.writers[part.writer - 1];

      if (!found || !part || !author?.agent) {
        return entry;
      }

      let other: Author = {
        ...author,
        id: `${author.id} other`,
        agent: { ...author.agent, personId: `${author.agent.personId} other` },
      };

      let suffix = 0;

      while (entry.writers.some((one) => sameWriter(one, other))) {
        suffix += 1;
        other = {
          ...author,
          id: `${author.id} other ${suffix}`,
          agent: { ...author.agent, personId: `${author.agent.personId} other ${suffix}` },
        };
      }

      return { ...entry, writers: entry.writers.with(part.writer - 1, other) };
    }

    case "undo_earlier_writer_of_run": {
      const other = otherStartOf(run, earlier);
      const author = other?.writers[0];

      if (!author) {
        return entry;
      }

      const known = writers.findIndex((one) => sameWriter(one, author));
      const place = known >= 0 ? known + 1 : writers.push(author);

      return line(({ back: all }) => {
        const at = all.findIndex(({ value, writer }) => value !== undefined && writer > 0);
        const found = all[at];

        return found ? { back: all.with(at, { ...found, writer: place }) } : null;
      });
    }

    case "undo_kept_swapped":
      return line((one) => {
        const next = swapped(one.keptFields);

        return next && { keptFields: next };
      });
    case "undo_kept_twice":
      return line(({ keptFields: [one, ...rest] }) =>
        one ? { keptFields: [one, one, ...rest] } : null,
      );
    case "undo_kept_missing":
      return line(({ keptFields: all, back: { length } }) =>
        all.length + length > 1 && all.length > 0 ? { keptFields: all.slice(0, -1) } : null,
      );
    case "undo_kept_missing_field":
      return line((one) =>
        isFree(one) && one.objectStays === 0
          ? { keptFields: [...one.keptFields, { field: "~", ...changed }] }
          : null,
      );
    case "undo_kept_of_the_run":
      return firstKeptAs(KeptReason.changed);
    case "undo_back_as_held":
      return firstKeptAs(held);
    case "undo_kept_deleted":
      return kept(() => ({ reason: isDeleted }));
    case "undo_kept_blocked":
      return firstKeptAs(blocked);
    case "undo_kept_in_use":
      return kept(() => ({ reason: inUse }));
    case "undo_kept_reason_unknown":
      return kept(() => ({ reason: 7 }));
    case "undo_kept_changed_as_held":
      return kept(({ reason }) => (reason === KeptReason.changed ? { reason: held } : null));
    case "undo_kept_held_as_changed":
      return kept(({ reason }) => (reason === held ? { reason: KeptReason.changed } : null));
    case "undo_kept_writer_other":
      return kept(() => ({ writer: stranger }));
    case "undo_kept_without_writer":
      return kept(() => ({ writer: 0 }));
    case "undo_in_back_and_kept":
      return line(({ back: [one], keptFields }) =>
        one && keptFields.length === 0 ? { keptFields: [{ field: one.name, ...changed }] } : null,
      );
    case "undo_place_with_a_mark":
      return givenPlace(() => ({ placeStays: blocked }));
    case "undo_place_without_writer":
      return givenPlace(() => ({ placeWriter: 0 }));
    case "undo_place_of_another":
      return markedPlace(KeptReason.changed, { place: atTop.place, placeStays: 0, placeWriter: 1 });
    case "undo_place_nowhere":
      return givenPlace(({ place }) => ({
        place: { ...atTop.place, ...place, parentId: "nowhere" },
      }));
    case "undo_place_in_itself":
      return givenPlace(({ place, objectId }) => ({
        place: { ...atTop.place, ...place, parentId: objectId },
      }));
    case "undo_place_with_another_key":
      return givenPlace(({ place }) => ({
        place: { ...atTop.place, ...place, order: new Uint8Array([7]) },
      }));
    case "undo_place_writer_alone":
      return line((one) => (one.placeWriter === 0 && isFree(one) ? { placeWriter: 1 } : null));
    case "undo_place_mark_object_full":
      return markedPlace(blocked, { placeStays: objectFull });
    case "undo_place_mark_unknown":
      return markedPlace(blocked, { placeStays: 7 });
    case "undo_place_mark_writer_other":
      return markedPlace(blocked, { placeWriter: stranger });
    case "undo_place_changed_as_blocked":
      return markedPlace(KeptReason.changed, { placeStays: blocked });
    case "undo_place_blocked_as_changed":
      return markedPlace(blocked, { placeStays: KeptReason.changed });
    case "undo_point_with_a_mark":
      return givenPoint({ pointStays: blocked });
    case "undo_point_without_writer":
      return givenPoint({ pointWriter: 0 });
    case "undo_point_of_another":
      return markedPoint(KeptReason.changed, { point: zero, pointStays: 0, pointWriter: 1 });
    case "undo_point_elsewhere":
      return givenPoint({ point: { x: 77, y: 7 } });
    case "undo_point_writer_alone":
      return line((one) => (one.pointWriter === 0 && isFree(one) ? { pointWriter: 1 } : null));
    case "undo_point_mark_object_full":
      return markedPoint(blocked, { pointStays: objectFull });
    case "undo_point_mark_unknown":
      return markedPoint(blocked, { pointStays: 7 });
    case "undo_point_changed_as_blocked":
      return markedPoint(KeptReason.changed, { pointStays: blocked });
    case "undo_point_blocked_as_changed":
      return markedPoint(blocked, { pointStays: KeptReason.changed });
    case "undo_object_and_field_stay":
      return used({ keptFields: [{ field: "m", ...changed }] });
    case "undo_object_and_place_stay":
      return used({ placeStays: blocked, placeWriter: ofTheRun });
    case "undo_object_changed":
      return used({ objectStays: KeptReason.changed });
    case "undo_object_as_held":
      return used({ objectStays: held });
    case "undo_object_writer_other":
      return used({ objectWriter: stranger });
    case "undo_object_writer_alone":
      return line((one) => (one.objectStays === 0 && isFree(one) ? { objectWriter: 1 } : null));
    case "undo_removed_and_more":
      return removed({ placeStays: blocked, placeWriter: ofTheRun });
    case "undo_removed_with_a_writer":
      return removed({ objectWriter: ofTheRun });
    case "undo_removed_of_another":
      return line((one) =>
        one.keptFields.length > 0 ? { ...noLine, objectId: one.objectId, removed: true } : null,
      );
    case "undo_removed_with_a_child":
      return line((one) => {
        const isParent = objects.some(({ place }) => place?.parentId === one.objectId);

        return isParent ? { ...noLine, objectId: one.objectId, removed: true } : null;
      });
    case "undo_removed_never_there":
      return withLine("~~~", { removed: true });
    case "undo_returned_swapped":
      return cameBack(swapped(returned));
    case "undo_returned_twice":
      return cameBack(firstBack ? [firstBack, ...returned] : null);
    case "undo_returned_still_there": {
      const there = objects.find((one) => one.back.length > 0);

      return there ? returnedAs({ id: there.objectId }) : entry;
    }

    case "undo_returned_of_another": {
      const gone = objects.find(isGone);

      return gone && firstBack
        ? lines(
            objects.filter((one) => one !== gone),
            {
              returned: [
                ...returned,
                { ...firstBack, object: { ...firstBack.object, id: gone.objectId } },
              ].toSorted((a, b) => byBytes(a.object.id, b.object.id)),
            },
          )
        : entry;
    }

    case "undo_returned_nowhere":
      return returnedAs({ place: { ...atTop.place, parentId: "nowhere" } });
    case "undo_returned_with_back":
      return firstReturned({ back: [added] });
    case "undo_returned_with_place":
      return firstReturned({ place: atTop.place, placeWriter: 1 });
    case "undo_returned_as_deleted":
      return firstReturned({ objectStays: isDeleted });
    case "undo_returned_and_removed":
      return firstReturned({ removed: true });
    case "undo_returned_fields_swapped": {
      const next = swapped(firstBack?.object.fields ?? []);

      return next ? returnedAs({ fields: next }) : entry;
    }

    case "undo_returned_field_twice": {
      const [first, ...rest] = firstBack?.object.fields ?? [];

      return first ? returnedAs({ fields: [first, first, ...rest] }) : entry;
    }

    case "undo_returned_too_large": {
      const value = valueOf({ case: "text", value: "x".repeat(valueLimit) });

      return returnedAs({
        fields: ["m", "n", "o", "p"].map((name) => ({ name, value, writer: 1 })),
      });
    }

    case "undo_returned_missing":
      return cameBack(returned.length > 1 ? returned.slice(0, -1) : null);
    case "undo_returned_elsewhere":
      return cameBack(
        firstBack ? [{ ...firstBack, elsewhere: !firstBack.elsewhere }, ...otherBacks] : null,
      );
    case "undo_returned_clamped":
      return cameBack(
        firstBack ? [{ ...firstBack, clamped: !firstBack.clamped }, ...otherBacks] : null,
      );
    case "undo_run_listed":
      return start ? { ...entry, writers: [...entry.writers, nobody, ...start.writers] } : entry;
    case "undo_writer_twice": {
      const uses = objects.flatMap(({ back: all }) => all.map(({ writer }) => writer));
      const writer = uses.findLast((one, at) => one > 1 && uses.indexOf(one) < at);
      const author = entry.writers[(writer ?? 0) - 1];
      let left = uses.filter((one) => one === writer).length;

      const next = objects.map((one) => ({
        ...one,
        back: one.back.map((field) => {
          left -= field.writer === writer ? 1 : 0;

          return field.writer === writer && left === 0
            ? { ...field, writer: entry.writers.length + 1 }
            : field;
        }),
      }));

      return author ? withLines(entry, next, [...entry.writers, author]) : entry;
    }

    case "undo_kept_writers_first": {
      const first = objects.flatMap(({ back: all, keptFields }) =>
        [...keptFields, ...all].map(({ writer }) => writer),
      );

      return lines(objects, { used: first });
    }

    case "undo_above_object_limit": {
      const value = valueOf({ case: "text", value: "x".repeat(valueLimit) });

      return line(({ back: all }) =>
        all.length > 3
          ? { back: all.map((one) => ({ ...one, value, writer: one.writer || 1 })) }
          : null,
      );
    }

    case "undo_with_all_bytes":
      return filled(entry, { bytes: undoLimit.bytes });
    case "undo_one_byte_too_many":
      return filled(entry, { bytes: undoLimit.bytes + 1 });
    case "undo_with_all_items":
      return filled(entry, { items: undoLimit.items });
    case "undo_unknown_inner_field": {
      const unknown = strangeField;

      const next = objects.map((one) => ({
        ...one,
        back: one.back.map((field) => ({ ...field, unknown })),
        keptFields: one.keptFields.map((field) => ({ ...field, unknown })),
        ...(one.place && { place: { ...one.place, unknown } }),
        ...(one.point && { point: { ...one.point, unknown } }),
        unknown,
      }));

      return lines(next, {
        returned: returned.map((one) => ({
          ...one,
          object: { ...one.object, unknown },
          unknown,
        })),
      });
    }
  }
};

const filled = (entry: Entry, { bytes, items }: Partial<Size>): Entry => {
  if (entry.kind.case !== "undo") {
    return entry;
  }

  const { objects, returned } = entry.kind.value;
  const size = sizeOfUndo({ objects, returned, writers: entry.writers.length });
  let left = bytes === undefined ? 0 : bytes - size.bytes;
  let more = items === undefined ? 0 : items - size.items;

  if (left < 0 || more < 0 || more > 3) {
    return entry;
  }

  const others = Array.from({ length: more }, (_, at): Author => ({ id: `another ${at}` }));

  const next = objects.map((line) => ({
    ...line,
    back: line.back.map((field) => {
      const { value } = field;
      const text = value?.kind.case === "text" ? value.kind.value : "";
      const longer = value?.kind.case === "text" ? Math.min(left, valueLimit - text.length) : 0;
      left -= longer;
      const writer = more > 0 ? entry.writers.length + more : field.writer;
      more -= more > 0 ? 1 : 0;

      return longer > 0
        ? { ...field, value: valueOf({ case: "text", value: text + "x".repeat(longer) }), writer }
        : { ...field, writer };
    }),
  }));

  return left === 0 && more === 0 ? withLines(entry, next, [...entry.writers, ...others]) : entry;
};

const inTheFirstRun = (entry: Entry, { before, log }: Earlier): Entry => {
  const all = [
    ...log.flatMap((bytes) => {
      const decoded = decodeEntry(bytes);

      return decoded.ok ? [decoded.value] : [];
    }),
    ...before,
  ];

  const [author] = all.find(({ kind }) => kind.case === "runStarted")?.writers ?? [];

  return author && entry.kind.case === "edit"
    ? { ...entry, writers: [author, ...entry.writers.slice(1)] }
    : entry;
};

const noLine: UndoneObject = {
  objectId: "",
  back: [],
  keptFields: [],
  place: undefined,
  placeStays: 0,
  placeWriter: 0,
  point: undefined,
  pointStays: 0,
  pointWriter: 0,
  objectStays: 0,
  objectWriter: 0,
  removed: false,
};

const withNumberOf = (entry: Entry, before: Entry | undefined): Entry => {
  if (
    before === undefined ||
    before.kind.case === "unknown" ||
    before.kind.case === "accessEnded"
  ) {
    return entry;
  }

  const { clientId, number, oldestOpenEdit } = before.kind.value;

  return withNumbers(entry, () => ({ clientId, number, oldestOpenEdit }));
};

interface Numbers {
  readonly clientId: string;
  readonly number: number;
  readonly oldestOpenEdit: number;
}

const withNumbers = (entry: Entry, change: (now: Numbers) => Partial<Numbers>): Entry => {
  const { kind } = entry;

  switch (kind.case) {
    case "edit":
      return { ...entry, kind: { case: "edit", value: { ...kind.value, ...change(kind.value) } } };
    case "runStarted": {
      const value = { ...kind.value, ...change(kind.value) };

      return { ...entry, kind: { case: "runStarted", value } };
    }

    case "runEnded": {
      const value = { ...kind.value, ...change(kind.value) };

      return { ...entry, kind: { case: "runEnded", value } };
    }

    case "undo":
      return { ...entry, kind: { case: "undo", value: { ...kind.value, ...change(kind.value) } } };
    case "accessEnded":
    case "unknown":
      return entry;
  }
};

const withUnknownParts = (entry: Entry): Entry => {
  const unknown = strangeField;
  const { kind } = entry;

  if (kind.case !== "edit") {
    return entry;
  }

  const { changes } = kind.value;
  const at = changes.findLastIndex((change) => withUnknownInside(change.kind) !== null);

  const next = changes.map(
    (change, index) => (index === at ? withUnknownInside(change.kind) : null) ?? change,
  );

  return {
    ...entry,
    writers: entry.writers.map(({ id, agent }) => ({
      id,
      ...(agent && { agent: { ...agent, unknown } }),
      unknown,
    })),
    kind: { case: "edit", value: { ...kind.value, changes: next, unknown } },
  };
};

const createDeleted = (entry: Entry, before: Entry | undefined): Entry => {
  const [objectId] = (before ? changesIn(before) : []).flatMap(({ kind }) =>
    kind.case === "deleted" ? [kind.value.object.id] : [],
  );

  const changes = changesIn(entry).map((change): StoredChange => {
    const { kind } = change;

    return kind.case === "created" && objectId !== undefined
      ? { kind: { case: "created", value: { ...kind.value, objectId } } }
      : change;
  });

  return withChanges(entry, changes);
};

const damageChange = (
  { kind }: StoredChange,
  damaged: Exclude<ChangeDamage, "unknown_inner_field">,
  other: number,
): StoredChange | null => {
  if (damaged === "unknown_change") {
    return { kind: { case: "unknown" }, unknown: strangeField };
  }

  if (kind.case === "fieldSet") {
    const set = (value: Partial<typeof kind.value>): StoredChange => ({
      kind: { case: "fieldSet", value: { ...kind.value, ...value } },
    });

    const { field, replaced, replacedWriter } = kind.value;

    switch (damaged) {
      case "unknown_value":
        return set({ field: { ...field, value: unknownValue } });
      case "replaced_value":
        return set({ replaced: otherValue(replaced) });
      case "replaced_content": {
        const content = otherContent(replaced);

        return content && set({ replaced: content });
      }

      case "replaced_writer_added":
        return replacedWriter === 0 ? set({ replacedWriter: other }) : null;
      case "replaced_writer_missing":
        return replacedWriter === 0 ? null : set({ replacedWriter: 0 });
      case "replaced_writer_other":
        return replacedWriter === 0 ? null : set({ replacedWriter: other });
      default:
        return null;
    }
  }

  if (kind.case === "created") {
    const { fields } = kind.value;
    const [first] = fields;

    if (damaged === "created_field_twice" && first) {
      return { kind: { case: "created", value: { ...kind.value, fields: [...fields, first] } } };
    }

    return damaged === "above_object_limit"
      ? createOf(kind.value.objectId, maxSize.canvasObject + 1)
      : null;
  }

  return kind.case === "deleted" ? damageDeleted(kind.value, damaged, other) : null;
};

const createOf = (objectId: string, size: number): StoredChange => {
  const names = ["l1", "l2", "l3", "l4"];
  const empty = names.map((name) => ({ name, value: nothing }));
  const left = size - objectSize({ id: objectId, type: "t", fields: empty });
  const share = Math.floor(left / names.length);

  const fields = names.map((name, at) => {
    const length = at === 0 ? left - share * (names.length - 1) : share;

    return { name, value: valueOf({ case: "text", value: "x".repeat(length) }) };
  });

  return { kind: { case: "created", value: { objectId, type: "t", ...atTop, fields } } };
};

const createsAboveTheLimit = (): ReadonlyArray<StoredChange> => {
  const { canvasObject, entry } = maxSize;
  const last = entry + 1 - 1024 - 3 * canvasObject;

  return [...["n1", "n2", "n3"].map((id) => createOf(id, canvasObject)), createOf("n4", last)];
};

const withUnknownInside = (kind: StoredChange["kind"]): StoredChange | null => {
  const unknown = strangeField;

  const inside = <T extends { readonly value: Value }>(field: T): T => {
    const inner = field.value.kind;

    const deep =
      inner.case === "nothing" ? ({ case: "nothing", value: { unknown } } as const) : inner;

    return { ...field, value: { kind: deep, unknown }, unknown };
  };

  switch (kind.case) {
    case "created": {
      const fields = kind.value.fields.map(inside);
      const place = { ...kind.value.place, unknown };
      const point = { ...kind.value.point, unknown };
      const value = { ...kind.value, fields, place, point, unknown };

      return { kind: { case: "created", value }, unknown };
    }

    case "fieldSet": {
      const field = inside(kind.value.field);

      return { kind: { case: "fieldSet", value: { ...kind.value, field, unknown } }, unknown };
    }

    case "pointSet": {
      const point = { ...kind.value.point, unknown };
      const replaced = { ...kind.value.replaced, unknown };

      return {
        kind: { case: "pointSet", value: { ...kind.value, point, replaced, unknown } },
        unknown,
      };
    }

    case "orderSet":
      return { kind: { case: "orderSet", value: { ...kind.value, unknown } }, unknown };
    case "moved": {
      const value = {
        ...kind.value,
        place: { ...kind.value.place, unknown },
        point: { ...kind.value.point, unknown },
        replacedPlace: { ...kind.value.replacedPlace, unknown },
        replacedPoint: { ...kind.value.replacedPoint, unknown },
        unknown,
      };

      return { kind: { case: "moved", value }, unknown };
    }

    case "deleted": {
      const { object } = kind.value;

      const fields = object.fields.map(inside);
      const place = { ...object.place, unknown };
      const point = { ...object.point, unknown };

      const ancestors = kind.value.ancestors.map((ancestor) => ({
        ...ancestor,
        point: { ...ancestor.point, unknown },
        unknown,
      }));

      const value = { object: { ...object, fields, place, point, unknown }, ancestors, unknown };

      return { kind: { case: "deleted", value }, unknown };
    }

    case "unknown":
      return null;
  }
};

const damageDeleted = (
  { object, ancestors }: Deleted,
  damaged: ChangeDamage,
  writer: number,
): StoredChange | null => {
  const [first, ...rest] = object.fields;
  const last = object.fields.at(-1);

  if (damaged === "deleted_type") {
    const other = { ...object, type: object.type === "t" ? "T" : "t" };

    return { kind: { case: "deleted", value: { object: other, ancestors } } };
  }

  const withFields = (fields: ReadonlyArray<StoredField>): StoredChange => ({
    kind: { case: "deleted", value: { object: { ...object, fields }, ancestors } },
  });

  if (!first || !last) {
    return null;
  }

  switch (damaged) {
    case "last_field_renamed":
      return withFields(object.fields.with(-1, { ...last, name: `${last.name}~` }));
    case "last_field_added":
      return withFields([...object.fields, { ...last, name: `${last.name}~` }]);
    case "last_field_content": {
      const other = otherContent(last.value);

      return other && withFields(object.fields.with(-1, { ...last, value: other }));
    }

    case "deleted_value":
      return withFields([{ ...first, value: otherValue(first.value) }, ...rest]);
    case "deleted_content": {
      const other = otherContent(first.value);

      return other && withFields([{ ...first, value: other }, ...rest]);
    }

    case "deleted_writer":
      return withFields([{ ...first, writer }, ...rest]);
    case "deleted_order":
      return rest.length > 0 ? withFields(object.fields.toReversed()) : null;
    case "deleted_field_missing":
      return withFields(rest);
    default:
      return null;
  }
};

export const unknownValue: Value = { kind: { case: "unknown" }, unknown: strangeField };

const otherValue = ({ kind }: Value): Value =>
  kind.case === "nothing" ? valueOf({ case: "flag", value: false }) : nothing;

const otherContent = ({ kind }: Value): Value | null => {
  switch (kind.case) {
    case "flag":
      return valueOf({ case: "flag", value: !kind.value });
    case "whole":
      return valueOf({ case: "whole", value: kind.value === 0 ? 1 : 0 });
    case "text":
      return valueOf({ case: "text", value: kind.value === "" ? "a" : "" });
    case "data":
      return valueOf({ case: "data", value: new Uint8Array(kind.value.length === 0 ? 1 : 0) });
    case "nothing":
    case "unknown":
      return null;
  }
};

const encoded = (entry: Entry): Uint8Array => {
  const result = encodeEntry(entry);

  if (result.ok) {
    return result.bytes;
  }

  throw new Error(`the schema refuses this entry: ${result.refusal.reason}`);
};
