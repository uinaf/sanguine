import * as v1 from "../../../proto/gen/v1.ts";

const digest = new Uint8Array(32);
const nothing: v1.Value = { kind: { case: "unknown" } };

const times = <T>(count: number, item: T): readonly T[] =>
  Array.from({ length: count }, () => item);

const setText = (length: number): v1.Change => ({
  kind: {
    case: "setField",
    value: {
      objectId: "o",
      field: { name: "n", value: { kind: { case: "text", value: "x".repeat(length) } } },
    },
  },
});

const edit = (changes: readonly v1.Change[], unknown?: Uint8Array): v1.Edit => ({
  clientId: "c",
  number: 1,
  digest,
  changes,
  unknown,
});

/** Edits up to the limits that take very different memory once they are read. */
export const edits: readonly (readonly [string, v1.Edit])[] = [
  ["15 long texts", edit(times(15, setText(65_500)))],
  ["10,000 short texts", edit(times(10_000, setText(1)))],
  ["10,000 empty changes", edit(times(10_000, { kind: { case: "unknown" } }))],
  [
    "147,456 empty fields",
    edit(
      times(36, {
        kind: {
          case: "create",
          value: { objectId: "o", type: "t", fields: times(4_096, { name: "n", value: nothing }) },
        },
      }),
    ),
  ],
  [
    "524,000 unknown fields",
    edit(
      [],
      Uint8Array.from({ length: 1_048_000 }, (_, index) => (index % 2 === 0 ? 120 : 1)),
    ),
  ],
];

const LARGEST_INPUT = 33_554_000;

/** As many copies of the edit as one input can hold. */
export const inputOf = (kind: "decide" | "preview", value: v1.Edit): v1.CoreInput => {
  const written = v1.encodeEdit(value);
  if (!written.ok) throw new Error(written.refusal.reason);
  const fits = Math.floor(LARGEST_INPUT / (written.bytes.length + 16));
  const proposal: v1.Proposal = { author: { id: "a" }, oldestOpenEdit: 1, edit: value };
  const proposals = times(Math.min(fits, kind === "decide" ? 256 : 100_000), proposal);

  return { kind: { case: kind, value: { proposals } } };
};
