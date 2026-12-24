import { readFileSync } from "node:fs";
import { resolve } from "node:path";
import { readSchema } from "../src/model.ts";
import { loadBlood } from "../test/blood.ts";
import { heavy, MEBIBYTE } from "../test/heavy.ts";

const schema = readSchema(
  readFileSync(resolve(import.meta.dirname, "../../../proto/v1/sanguine.proto"), "utf8"),
);

const mebibytes = (bytes: number): string => (bytes / MEBIBYTE).toFixed(1);

for (const { what, make } of heavy) {
  const { bytes, items, allowed, read } = make();
  const blood = await loadBlood(schema);
  read(blood);
  console.log(
    `${what}: ${mebibytes(bytes.length)} MiB and ${items} items take ${mebibytes(blood.memory())} MiB of ${mebibytes(allowed)}`,
  );
}
