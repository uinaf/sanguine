import { readFileSync } from "node:fs";
import { resolve } from "node:path";
import {
  encodeClientMessage,
  encodeCoreInput,
  type Encoded,
  encodeEdit,
  encodeEntry,
  type Entry,
  itemsInCoreInput,
} from "../../../proto/gen/v1.ts";
import { readSchema } from "../src/model.ts";
import { type Blood, loadBlood } from "../test/blood.ts";
import { edits, heaviest, inputOf, smallEdits, times } from "../test/shapes.ts";

const schema = readSchema(
  readFileSync(resolve(import.meta.dirname, "../../../proto/v1/sanguine.proto"), "utf8"),
);

const mebibytes = (bytes: number): string => `${(bytes / 1_048_576).toFixed(1)} MiB`;

const attempt = (work: () => void): string => {
  try {
    work();

    return "";
  } catch (error) {
    return `, ${String(error)}`;
  }
};

const measure = async (
  what: string,
  written: Encoded,
  read: (blood: Blood, bytes: Uint8Array) => void,
): Promise<void> => {
  if (!written.ok) {
    throw new Error(`${what}: ${written.refusal.reason} ${written.refusal.field}`);
  }

  const { bytes } = written;
  const blood = await loadBlood(schema);
  const result = attempt(() => read(blood, bytes));
  console.log(`${what}: ${mebibytes(bytes.length)} takes ${mebibytes(blood.memory())}${result}`);
};

for (const [what, edit] of edits) {
  await measure(`Edit, ${what}`, encodeEdit(edit), (blood, bytes) => blood.read("Edit", bytes));
  await measure(
    `ClientMessage, ${what}`,
    encodeClientMessage({ oldestOpenEdit: 1, kind: { case: "edit", value: edit } }),
    (blood, bytes) => blood.read("ClientMessage", bytes),
  );
}

for (const kind of ["decide", "preview"] as const) {
  const input = heaviest(kind);
  await measure(
    `CoreInput, heaviest ${kind} with ${itemsInCoreInput(input)} items`,
    encodeCoreInput(input),
    (blood, bytes) => blood.read("CoreInput", bytes),
  );

  for (const [what, edit] of [...edits, ...smallEdits]) {
    const input = inputOf(kind, edit);
    await measure(
      `CoreInput, ${kind} with ${itemsInCoreInput(input)} items, ${what}`,
      encodeCoreInput(input),
      (blood, bytes) => blood.read("CoreInput", bytes),
    );
  }
}

const entryOf = (unknown?: Uint8Array): Entry => ({
  format: 1,
  author: { id: "a" },
  clientId: "c",
  editNumber: 1,
  digest: new Uint8Array(32),
  changes: times(4060, { kind: { case: "unknown" }, unknown }),
});

const entry = encodeEntry(entryOf());

if (!entry.ok) {
  throw new Error(entry.refusal.reason);
}

const loads: ReadonlyArray<readonly [string, ReadonlyArray<Uint8Array>]> = [
  ["4 entries of 8 MiB", times(4, new Uint8Array(8_380_000))],
  ["10,000 entries of 3,300 bytes", times(10_000, new Uint8Array(3300))],
  [
    "entries of 4,060 empty changes",
    times(Math.floor(33_554_000 / (entry.bytes.length + 4)), entry.bytes),
  ],
];

for (const [what, entries] of loads) {
  const written = encodeCoreInput({ kind: { case: "load", value: { after: 0, entries } } });
  await measure(`load of ${what}, not read`, written, (blood, bytes) =>
    blood.read("CoreInput", bytes),
  );
  await measure(`load of ${what}, one at a time`, written, (blood, bytes) => {
    console.log(`  read ${blood.load(bytes, false)} of ${entries.length}`);
  });
  await measure(`load of ${what}, all at once`, written, (blood, bytes) => {
    console.log(`  read ${blood.load(bytes, true)} of ${entries.length}`);
  });
}
