import { readFileSync } from "node:fs";
import { resolve } from "node:path";
import * as v1 from "../../../proto/gen/v1.ts";
import { readSchema } from "../src/model.ts";
import { type Blood, loadBlood } from "../test/blood.ts";
import { edits, inputOf } from "../test/shapes.ts";

const schema = readSchema(
  readFileSync(resolve(import.meta.dirname, "../../../proto/v1/sanguine.proto"), "utf8"),
);
const mebibytes = (bytes: number): string => `${(bytes / 1_048_576).toFixed(1)} MiB`;

const attempt = (work: () => unknown): string => {
  try {
    work();

    return "ok";
  } catch (error) {
    return String(error);
  }
};

const measure = async (what: string, root: string, written: v1.Encoded): Promise<void> => {
  if (!written.ok) throw new Error(`${what}: ${written.refusal.reason}`);
  const { bytes } = written;
  const blood: Blood = await loadBlood(schema);
  const result = attempt(() => blood.read(root, bytes));
  const next = result === "ok" ? "" : `, then ${attempt(() => blood.read(root, bytes))}`;
  console.log(
    `${root} with ${what}: ${mebibytes(bytes.length)} takes ${mebibytes(blood.memory())}, ${result}${next}`,
  );
};

for (const [what, edit] of edits) await measure(what, "Edit", v1.encodeEdit(edit));

for (const kind of ["decide", "preview"] as const) {
  for (const [what, edit] of edits) {
    await measure(
      `${kind} of edits with ${what}`,
      "CoreInput",
      v1.encodeCoreInput(inputOf(kind, edit)),
    );
  }
}

for (const [count, size] of [
  [4, 8_380_000],
  [10_000, 3_300],
] as const) {
  const entries = Array.from({ length: count }, () => new Uint8Array(size));
  await measure(
    `load of ${count} entries`,
    "CoreInput",
    v1.encodeCoreInput({ kind: { case: "load", value: { after: 0, entries } } }),
  );
}
