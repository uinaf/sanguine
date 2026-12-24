import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import { resolve } from "node:path";
import { test } from "vite-plus/test";
import { readSchema } from "../src/model.ts";
import { loadBlood } from "./blood.ts";
import { spareOf } from "./cost.ts";
import { heaviestEntry, heavy, load, MEBIBYTE, most, PEAK, PER_ITEM } from "./heavy.ts";
import { times } from "./shapes.ts";
import { messageOf } from "./values.ts";

const source = readFileSync(
  resolve(import.meta.dirname, "../../../proto/v1/sanguine.proto"),
  "utf8",
);

const schema = readSchema(source);
const SLOW = { timeout: 60_000 };

for (const { what, peak, make } of heavy) {
  test(`${what}: reading it takes no more than the rule allows`, SLOW, async () => {
    const { allowed, read } = make();
    const blood = await loadBlood(schema);
    read(blood);
    const taken = blood.memory();
    assert.ok(taken < allowed, `${taken / MEBIBYTE} MiB, more than ${allowed / MEBIBYTE}`);
    assert.ok(taken < PEAK[peak] * MEBIBYTE, `${taken / MEBIBYTE} MiB`);
  });
}

const besideInput = async (count: number): Promise<number> => {
  const { bytes, read } = load(times(count, heaviestEntry));
  const input = await loadBlood(schema);
  assert.equal(input.read("CoreInput", bytes).kind, "value");
  const whole = await loadBlood(schema);
  read(whole);

  return (whole.memory() - input.memory()) / MEBIBYTE;
};

test("a load holds one entry at a time", SLOW, async () => {
  const one = await besideInput(1);
  const three = await besideInput(3);
  assert.ok(one > 10, `one entry took only ${one} MiB, so this test sees nothing`);
  assert.ok(three < one + 1, `${three} MiB for three entries, ${one} MiB for one`);
});

test("the rules follow from the sizes of the records", async () => {
  const blood = await loadBlood(schema);

  const sizeOf = (name: string): number =>
    blood.sizeOf(schema.messages.findIndex((message) => message.name === name));

  const roots = [
    ["Edit", PER_ITEM.edit],
    ["EditContent", PER_ITEM.edit],
    ["CoreInput", PER_ITEM.coreInput],
    ["Entry", PER_ITEM.entry],
  ] as const;

  for (const [name, perItem] of roots) {
    const spare = spareOf(schema, messageOf(schema, name), perItem, sizeOf);
    assert.ok(spare < 1024, `${name}: ${spare} bytes are in no item`);
  }
});

test("the schema names a peak that the rules cannot pass", () => {
  const list = messageOf(schema, "Entries").fields.find(({ name }) => name === "entries");
  assert.ok(list?.maxCount !== undefined);
  assert.ok(most.coreInput < PEAK.coreInput * MEBIBYTE, `${most.coreInput / MEBIBYTE} MiB`);
  assert.ok(most.entry < PEAK.entry * MEBIBYTE, `${most.entry / MEBIBYTE} MiB`);
  const load = most.load(list.maxCount);
  assert.ok(load < PEAK.load * MEBIBYTE, `${load / MEBIBYTE} MiB`);

  for (const peak of [PEAK.coreInput, PEAK.entry, PEAK.load]) {
    assert.ok(source.includes(`less than ${peak} MiB`), `${peak} MiB`);
  }
});
