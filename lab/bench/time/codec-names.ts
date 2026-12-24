import { CouldNotRun } from "../../../tools/exit.ts";
import type { Kind } from "../workloads.ts";
import { plainName } from "./codec-profile.ts";

const schema = (...names: ReadonlyArray<string>) =>
  names.map((name) => `blood$schema_schema.${name}`);

const drops = (...types: ReadonlyArray<string>) => types.map((type) => `__blood_drop_t_${type}`);

const always = [
  ...schema("v1.read_core_input", "v1.read_decide", "v1.read_proposal", "v1.read_author"),
  ...schema("v1.Edit.has_unknown", "v1.Entry.encode", "v1.CoreOutput.encode"),
  ...schema("v1.write_entry", "v1.write_core_output", "v1.write_value"),
  ...schema("wire.Reader.text", "wire.Reader.bytes", "wire.Reader.length", "wire.copied"),
  ...schema("wire.Writer.text", "wire.Writer.bytes", "wire.Writer.pair", "wire.Writer.grow"),
  ...drops("Edit", "Entry", "Buf_Vec_u8"),
];

const oneField = [
  ...schema("v1.read_field", "v1.read_value", "v1.write_field_set", "v1.write_field"),
  ...drops("Field"),
];

const expected: Record<Kind["name"], ReadonlyArray<string>> = {
  create: [
    ...schema(
      "v1.read_create",
      "v1.read_field",
      "v1.read_value",
      "v1.write_create",
      "v1.write_field",
    ),
    ...drops("Create", "Field"),
  ],
  move: oneField,
  set: oneField,
  text: oneField,
  delete: [
    ...schema("v1.read_delete", "v1.write_deleted", "v1.write_canvas_object"),
    ...schema("v1.write_stored_field"),
    ...drops("CanvasObject", "StoredField"),
  ],
};

/** Refuses a build in which a function that belongs to the messages of an edit has another name. */
export function requireNames(
  names: Iterable<string>,
  kinds: Iterable<Kind["name"]>,
  isCodec: (name: string) => boolean,
): void {
  const found = new Set([...names].map(plainName));

  for (const kind of new Set(kinds)) {
    const missing = [...always, ...expected[kind]].filter(
      (name) => !found.has(name) || !isCodec(name),
    );

    if (missing.length > 0) {
      throw new CouldNotRun(
        `the build does not name these functions for the messages of a ${kind}: ${missing.join(", ")}`,
      );
    }
  }
}
