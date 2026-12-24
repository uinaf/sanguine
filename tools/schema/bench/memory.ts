import { loadBlood } from "../test/blood.ts";
import { heavy, MEBIBYTE } from "../test/heavy.ts";
import { schema } from "../test/schema.ts";

const mebibytes = (bytes: number): string => (bytes / MEBIBYTE).toFixed(1);

for (const { what, make } of heavy) {
  const { bytes, items, allowed, read } = make();
  const blood = await loadBlood(schema);
  read(blood);
  console.log(
    `${what}: ${mebibytes(bytes.length)} MiB and ${items} items take ${mebibytes(blood.memory())} MiB of ${mebibytes(allowed)}`,
  );
}
