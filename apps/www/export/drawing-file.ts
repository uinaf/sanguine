import { decodeEntry } from "@sanguine.build/proto/v1";
import { array, type InferOutput, literal, object, string } from "valibot";

export const DrawingFile = object({
  file: literal("sanguine-drawing-1"),
  from: string(),
  takenAt: string(),
  history: string(),
  entries: array(string()),
});

export type DrawingFile = InferOutput<typeof DrawingFile>;

export type SavedStroke = {
  readonly id: string;
  readonly by: string;
  readonly savedAt: number;
  readonly ink: string;
};

/** Every stroke that nobody erased, the oldest first. Throws when it cannot read all of the file. */
export function readDrawing(drawing: DrawingFile): ReadonlyArray<SavedStroke> {
  const strokes = new Map<string, SavedStroke>();

  for (const [index, text] of drawing.entries.entries()) {
    const at = `entry ${index + 1}`;
    const read = decodeEntry(new Uint8Array(Buffer.from(text, "base64")));

    if (!read.ok) {
      throw new Error(`${at} is damaged: ${read.refusal.reason}`);
    }

    const { kind, writers, savedAt } = read.value;

    if (kind.case !== "edit") {
      throw new Error(`${at} is not an edit: ${kind.case}`);
    }

    const by = writers[0]?.id ?? "";

    for (const { kind: change } of kind.value.changes) {
      const field =
        change.case === "created"
          ? change.value.fields[0]
          : change.case === "fieldSet"
            ? change.value.field
            : undefined;

      if (change.case === "deleted") {
        strokes.delete(change.value.object.id);
      } else if (
        (change.case === "created" || change.case === "fieldSet") &&
        field?.name === "ink" &&
        field.value.kind.case === "text"
      ) {
        const { objectId: id } = change.value;
        const first = strokes.get(id) ?? { id, by, savedAt };

        strokes.set(id, { ...first, ink: field.value.kind.value });
      } else {
        throw new Error(`${at} has a change that no drawing has: ${change.case}`);
      }
    }
  }

  return [...strokes.values()].filter(({ ink }) => ink !== "");
}
