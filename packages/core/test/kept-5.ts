import { mkdtemp, readFile, rm, writeFile } from "node:fs/promises";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { pathToFileURL } from "node:url";

import {
  decodeEntry,
  decodeSnapshotPart,
  encodeEntry,
  type Decoded,
  type Encoded,
  type Entry,
  type EntryKind,
  type Kept,
  KeptReason,
  RunStage,
  type SnapshotPart,
  type Undo,
  type UndoneObject,
  type Value,
} from "@sanguine.build/proto/v1";
import { custom, function_, is, object, parse } from "valibot";

import { readSchema } from "../../../tools/schema/src/model.ts";
import { typescript } from "../../../tools/schema/src/typescript.ts";
import type { Core } from "../src/core.ts";
import { brief, load, nameOfAuthor, newCore, plain, takeAll, view } from "./words.ts";

type OldBack = { name: string; value?: Value | undefined; writer: number; replaced: Value };

type OldLine = { objectId: string; back: ReadonlyArray<OldBack>; keptParts: ReadonlyArray<Kept> };

type OldUndo = Omit<Undo, "objects" | "returned"> & { objects: ReadonlyArray<OldLine> };

type OldKind = Exclude<EntryKind, { case: "undo" }> | { case: "undo"; value: OldUndo };

type OldEntry = Omit<Entry, "kind"> & { kind: OldKind };

type OldRun = {
  readonly author: number;
  readonly stage: RunStage;
  readonly undoneAt: number;
  readonly beyondFields: boolean;
  readonly earlier: ReadonlyArray<{
    objectId: string;
    name: string;
    value?: Value | undefined;
    writer: number;
  }>;
};

type OldPart = Omit<SnapshotPart, "runs" | "forgottenRun"> & { runs: ReadonlyArray<OldRun> };

const made = <T>() => custom<T>((input) => is(function_(), input));

const OldCodec = object({
  decodeEntry: made<(bytes: Uint8Array) => Decoded<OldEntry>>(),
  encodeEntry: made<(entry: OldEntry) => Encoded>(),
  hasUnknownKindEntry: made<(entry: OldEntry) => boolean>(),
  decodeSnapshotPart: made<(bytes: Uint8Array) => Decoded<OldPart>>(),
  encodeSnapshotPart: made<(part: OldPart) => Encoded>(),
  hasUnknownSnapshotPart: made<(part: OldPart) => boolean>(),
});

async function openOldCodec() {
  const source = await readFile(new URL("kept/format-5.proto", import.meta.url), "utf8");
  const wire = new URL("../../../proto/ts/wire.ts", import.meta.url).href;
  const { whole } = typescript(readSchema(source), "format-5.proto", "v1");
  const folder = await mkdtemp(join(tmpdir(), "sanguine-format-5-"));
  const file = join(folder, "messages.ts");

  try {
    await writeFile(file, whole.replace('from "../ts/wire.ts"', `from ${JSON.stringify(wire)}`));

    return parse(OldCodec, await import(/* @vite-ignore */ pathToFileURL(file).href));
  } finally {
    await rm(folder, { recursive: true });
  }
}

const old = await openOldCodec();

const isSame = (left: Uint8Array, right: Uint8Array): boolean => Buffer.compare(left, right) === 0;

function refuse(why: string): never {
  throw new Error(why);
}

function bytesOf(encoded: Encoded): Uint8Array {
  return encoded.ok ? encoded.bytes : refuse(`cannot be written: ${JSON.stringify(encoded)}`);
}

/** Only the bytes that a server of that time could have written. */
export function readOldEntry(bytes: Uint8Array): OldEntry {
  const entry = old.decodeEntry(bytes);

  if (!entry.ok) {
    return refuse(`no entry of format 5: ${entry.refusal.reason} at byte ${entry.refusal.at}`);
  }

  if (entry.value.format !== 5) {
    return refuse(`an entry of format ${entry.value.format}, not 5`);
  }

  if (old.hasUnknownKindEntry(entry.value)) {
    return refuse("an entry with a kind that format 5 does not have");
  }

  return isSame(bytesOf(old.encodeEntry(entry.value)), bytes)
    ? entry.value
    : refuse("an entry that format 5 would write in other bytes");
}

export function readOldPart(bytes: Uint8Array): OldPart {
  const part = old.decodeSnapshotPart(bytes);

  if (!part.ok) {
    return refuse(`no part of format 1: ${part.refusal.reason} at byte ${part.refusal.at}`);
  }

  if (part.value.format !== 1) {
    return refuse(`a part of format ${part.value.format}, not 1`);
  }

  return !old.hasUnknownSnapshotPart(part.value) &&
    isSame(bytesOf(old.encodeSnapshotPart(part.value)), bytes)
    ? part.value
    : refuse("a part that format 1 would write in other bytes");
}

const withFormat = (format: number, bytes: Uint8Array): Uint8Array =>
  Uint8Array.of(8, format, ...bytes.subarray(2));

function lineOf({ objectId, back, keptParts }: OldLine): UndoneObject {
  const isGone = keptParts.some(({ field }) => field === "");

  if (isGone && (back.length > 0 || keptParts.length > 1)) {
    return refuse(`the line of ${objectId} says that the object is gone, and more`);
  }

  if (keptParts.some(({ reason }) => (reason === KeptReason.deleted) !== isGone)) {
    return refuse(`the line of ${objectId} has a reason in the wrong place`);
  }

  return {
    objectId,
    back: back.map(({ name, value, writer }) => ({ name, value, writer })),
    keptFields: isGone ? [] : keptParts,
    ...{ placeStays: KeptReason.unspecified, placeWriter: 0 },
    ...{ pointStays: KeptReason.unspecified, pointWriter: 0 },
    objectStays: isGone ? KeptReason.deleted : KeptReason.unspecified,
    objectWriter: keptParts.find(({ field }) => field === "")?.writer ?? 0,
    removed: false,
  };
}

/** Only an undo has another form in format 6. */
export function convertEntry(bytes: Uint8Array): Uint8Array {
  const { kind, ...rest } = readOldEntry(bytes);

  if (kind.case !== "undo") {
    return withFormat(6, bytes);
  }

  const value = { ...kind.value, objects: kind.value.objects.map(lineOf), returned: [] };

  return bytesOf(encodeEntry({ ...rest, format: 6, kind: { case: "undo", value } }));
}

function oldAgain(core: Core, bytes: Uint8Array): Uint8Array {
  const entry = decodeEntry(bytes);

  if (!entry.ok || entry.value.format !== 6) {
    return refuse("the new entry has not format 6");
  }

  const { kind, ...rest } = entry.value;

  if (kind.case !== "undo") {
    return withFormat(5, bytes);
  }

  const { returned, objects, ...undo } = kind.value;
  const held = view(core, "confirmed").whole.objects;

  if (returned.length > 0) {
    return refuse("no undo of format 5 brings an object back");
  }

  const lines = objects.map(({ objectId, back, keptFields, objectStays, objectWriter }) => ({
    objectId,
    back: back.map((each) => ({
      ...each,
      replaced:
        held.find(({ id }) => id === objectId)?.fields.find(({ name }) => name === each.name)
          ?.value ?? refuse(`${objectId}.${each.name} goes back, but nobody has written it`),
    })),
    keptParts:
      objectStays === KeptReason.unspecified
        ? keptFields
        : [{ field: "", reason: objectStays, writer: objectWriter }],
  }));

  return bytesOf(
    old.encodeEntry({
      ...rest,
      format: 5,
      kind: { case: "undo", value: { ...undo, objects: lines } },
    }),
  );
}

const authorIn = ({ writers }: Pick<SnapshotPart, "writers">, place: number): string => {
  const author = writers[place - 1];

  return place === 0 ? "nobody" : author === undefined ? refuse("no writer") : nameOfAuthor(author);
};

const sharedOf = (parts: ReadonlyArray<OldPart | SnapshotPart>) => ({
  positions: [...new Set(parts.map(({ position }) => position))],
  objects: parts.flatMap((part) =>
    part.objects.map((each) => ({
      ...each,
      placeWriter: authorIn(part, each.placeWriter),
      pointWriter: authorIn(part, each.pointWriter),
      fields: each.fields.map((field) => ({ ...field, writer: authorIn(part, field.writer) })),
    })),
  ),
  deletedIds: parts.flatMap(({ deletedIds }) => deletedIds),
  saved: parts.flatMap(({ clients }) =>
    clients.flatMap(({ clientId, floor, saved }) =>
      saved.map((each) => ({ ...each, clientId, floor })),
    ),
  ),
  ends: parts.flatMap(({ ends }) => ends),
});

type Known = {
  readonly author: string;
  readonly stage: RunStage;
  readonly undoneAt: number;
  readonly earlier: "more than fields" | ReadonlyArray<ReadonlyArray<unknown>>;
};

const oldRuns = (parts: ReadonlyArray<OldPart>): ReadonlyArray<Known> =>
  parts.flatMap((part) =>
    part.runs.map(({ author, stage, undoneAt, beyondFields, earlier }) => ({
      ...{ author: authorIn(part, author), stage, undoneAt },
      earlier: beyondFields
        ? "more than fields"
        : earlier.map(({ objectId, name, value, writer }) => [
            ...[objectId, name, value === undefined ? undefined : plain(value)],
            authorIn(part, writer),
          ]),
    })),
  );

const newRuns = (parts: ReadonlyArray<SnapshotPart>): ReadonlyArray<Known> =>
  parts.flatMap((part) =>
    part.runs.map(({ author, stage, closedAt, earlier }) => {
      const fields = earlier.flatMap(({ objectId, kind }) =>
        kind.case === "field"
          ? [
              [
                ...[objectId, kind.value.name],
                kind.value.value === undefined ? undefined : plain(kind.value.value),
                authorIn(part, kind.value.writer),
              ],
            ]
          : [],
      );

      return {
        ...{ author: authorIn(part, author), stage },
        undoneAt: stage === RunStage.undone ? closedAt : 0,
        earlier: fields.length === earlier.length ? fields : "more than fields",
      };
    }),
  );

/** Everything that an old snapshot says, in a form that `newSnapshot` has too. */
export function oldSnapshot(bytes: ReadonlyArray<Uint8Array>) {
  const parts = bytes.map(readOldPart);

  return { ...sharedOf(parts), runs: oldRuns(parts) };
}

export function newSnapshot(bytes: ReadonlyArray<Uint8Array>) {
  const parts = bytes.map((each) => {
    const part = decodeSnapshotPart(each);

    return part.ok ? part.value : refuse("no part of today");
  });

  return { ...sharedOf(parts), runs: newRuns(parts) };
}

/**
 * Converts a whole log, and takes a snapshot after every entry from the new log alone. An old snapshot
 * is never a source. Each entry goes back to its old bytes before the core gets the new one, so nothing
 * is lost on the way that the canvas does not have.
 */
export async function convertLog(entries: ReadonlyArray<Uint8Array>, convert = convertEntry) {
  const core = await newCore();
  const log: Array<Uint8Array> = [];
  const snapshots: Array<{ after: number; parts: ReadonlyArray<Uint8Array> }> = [];

  for (const [index, bytes] of entries.entries()) {
    const kept = bytes.slice();
    const next = convert(bytes);

    if (!isSame(oldAgain(core, next), kept) || !isSame(bytes, kept)) {
      refuse(`entry ${index + 1} does not go back to its old bytes`);
    }

    const said = brief(core, load(index, next));

    if (said !== "nothing") {
      refuse(`entry ${index + 1} is no entry of this canvas: ${said}`);
    }

    log.push(next);
    snapshots.push({ after: index + 1, parts: takeAll(core) });
  }

  return { entries: log, snapshots };
}
