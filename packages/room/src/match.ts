import type { CoreOutputKind, Proposal } from "@sanguine.build/core";
import { format } from "./format.ts";
import {
  type Author,
  type Change,
  decodeEntry,
  type Edit,
  type Entry,
  type EntryKind,
  type Field,
  type Place,
  type Point,
  type StoredChange,
  type Value,
} from "@sanguine.build/proto/v1";

type Batch = Extract<CoreOutputKind, { case: "toStore" }>["value"];

const isSameBytes = (one: Uint8Array, other: Uint8Array): boolean =>
  one.length === other.length && one.every((byte, index) => byte === other[index]);

function isSameValue({ kind: one }: Value, { kind: other }: Value): boolean {
  if (one.case === "unknown" || other.case === "unknown") {
    return false;
  }

  if (one.case === "data" && other.case === "data") {
    return isSameBytes(one.value, other.value);
  }

  return one.case === other.case && (one.case === "nothing" || one.value === other.value);
}

const isSameField = (one: Field, other: Field): boolean =>
  one.name === other.name && isSameValue(one.value, other.value);

const isSamePlace = (one: Place, other: Place): boolean =>
  one.parentId === other.parentId && isSameBytes(one.order, other.order);

const isSamePoint = (one: Point, other: Point): boolean => one.x === other.x && one.y === other.y;

function isResultOf({ kind: stored }: StoredChange, { kind: asked }: Change): boolean {
  if (stored.case === "created" && asked.case === "create") {
    const { objectId, type, fields, place, point } = stored.value;

    return (
      objectId === asked.value.objectId &&
      type === asked.value.type &&
      isSamePlace(place, asked.value.place) &&
      isSamePoint(point, asked.value.point) &&
      fields.length === asked.value.fields.length &&
      asked.value.fields.every((field, index) => {
        const other = fields[index];

        return other !== undefined && isSameField(field, other);
      })
    );
  }

  if (stored.case === "fieldSet" && asked.case === "setField") {
    return (
      stored.value.objectId === asked.value.objectId &&
      isSameField(stored.value.field, asked.value.field)
    );
  }

  if (stored.case === "moved" && asked.case === "move") {
    return (
      stored.value.objectId === asked.value.objectId &&
      isSamePlace(stored.value.place, asked.value.place) &&
      isSamePoint(stored.value.point, asked.value.point)
    );
  }

  if (stored.case === "pointSet" && asked.case === "setPoint") {
    return (
      stored.value.objectId === asked.value.objectId &&
      isSamePoint(stored.value.point, asked.value.point)
    );
  }

  if (stored.case === "orderSet" && asked.case === "setOrder") {
    return (
      stored.value.objectId === asked.value.objectId &&
      isSameBytes(stored.value.order, asked.value.order)
    );
  }

  return (
    stored.case === "deleted" &&
    asked.case === "delete" &&
    stored.value.object.id === asked.value.objectId
  );
}

function isAuthor(author: Author, { sender, edit }: Proposal, position: number): boolean {
  const { id, agent } = sender;
  const run = edit.request?.kind.case === "startRun" ? position : edit.run;

  return (
    author.id === id &&
    author.agent?.personId === agent?.personId &&
    (author.agent?.run ?? 0) === run
  );
}

function isContentOf(stored: EntryKind, { changes, request }: Edit): boolean {
  if (request === undefined) {
    return (
      stored.case === "edit" &&
      stored.value.changes.length === changes.length &&
      changes.every((change, index) => {
        const other = stored.value.changes[index];

        return other !== undefined && isResultOf(other, change);
      })
    );
  }

  const { kind: asked } = request;

  if (stored.case === "runStarted" && asked.case === "startRun") {
    const { name, plannedObjects } = asked.value;

    return stored.value.name === name && stored.value.plannedObjects === plannedObjects;
  }

  if (stored.case === "runEnded" && asked.case === "endRun") {
    return stored.value.run === asked.value.run && stored.value.reason === asked.value.reason;
  }

  return stored.case === "undo" && asked.case === "undoRun" && stored.value.run === asked.value.run;
}

function isEntryOf(entry: Entry, asked: Proposal, savedAt: number, position: number): boolean {
  const { kind, writers } = entry;
  const { edit } = asked;
  const [author] = writers;

  return (
    entry.format === format &&
    kind.case !== "unknown" &&
    kind.case !== "accessEnded" &&
    author !== undefined &&
    isAuthor(author, asked, position) &&
    entry.savedAt === savedAt &&
    kind.value.clientId === edit.clientId &&
    kind.value.number === edit.number &&
    isSameBytes(kind.value.digest, edit.digest) &&
    isContentOf(kind, edit)
  );
}

/**
 * Whether the core decided the edits of the group in their order, and each new entry has the
 * changes or the request, the author and the time of its own edit. Earlier writers, replaced values and
 * the content and the ancestors of a deleted object come from the core alone, so nobody can compare them here. Nor can
 * they compare what an undo puts back. The core may stop early, but only after the first edit.
 */
export function findWrongBatch(
  { expectedHead, entries, decided }: Batch,
  group: ReadonlyArray<Proposal>,
  savedAt: number,
): string | undefined {
  const proposals = group.slice(0, decided.length);

  const areTheirs = proposals.every(({ edit }, index) => {
    const named = decided[index];

    return named?.clientId === edit.clientId && named.editNumber === edit.number;
  });

  if (decided.length === 0 || decided.length !== proposals.length || !areTheirs) {
    return "the core decided another edit";
  }

  let head = expectedHead;

  const areOfThem = proposals.every((asked, index) => {
    const position = decided[index]?.position ?? 0;

    if (position === 0) {
      return true;
    }

    const entry = decodeEntry(entries[head - expectedHead] ?? new Uint8Array());

    head += 1;

    return entry.ok && position === head && isEntryOf(entry.value, asked, savedAt, position);
  });

  return areOfThem && head === expectedHead + entries.length
    ? undefined
    : "the core made an entry with other content";
}
