import {
  type Author,
  type CanvasObject,
  decodeEntry,
  type SavedEdit,
  type Value,
} from "@sanguine.build/proto/v1";

/** An object with the whole writer in each field, in place of a number. */
export type WrittenObject = {
  readonly id: string;
  readonly type: string;
  readonly fields: ReadonlyArray<{
    readonly name: string;
    readonly value: Value;
    readonly writer: Author;
  }>;
};

/** The number of a writer counts only in the message that has it. So do this before joining pages. */
export function withWriters({
  objects,
  writers,
}: {
  readonly objects: ReadonlyArray<CanvasObject>;
  readonly writers: ReadonlyArray<Author>;
}): Array<WrittenObject> {
  const writerAt = (place: number): Author => {
    const writer = writers[place - 1];

    if (writer === undefined) {
      throw new RangeError(`a field names writer ${place} of ${writers.length}`);
    }

    return writer;
  };

  return objects.map(({ id, type, fields }) => ({
    id,
    type,
    fields: fields.map(({ name, value, writer }) => ({ name, value, writer: writerAt(writer) })),
  }));
}

/** The edit that an entry saved. Nothing when it cannot be read or is of another kind. */
export function savedEditIn(bytes: Uint8Array): SavedEdit | undefined {
  const entry = decodeEntry(bytes);

  return entry.ok && entry.value.kind.case === "edit" ? entry.value.kind.value : undefined;
}
