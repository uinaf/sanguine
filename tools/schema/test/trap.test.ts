import assert from "node:assert/strict";
import { test } from "vite-plus/test";
import { function_ as callable, object, parse } from "valibot";
import { readBuilt } from "../../built.ts";
import { type Answer, type Blood, loadBlood } from "./blood.ts";
import { schema } from "./schema.ts";

const [first] = schema.messages.filter(({ root }) => root !== undefined);

assert.ok(first !== undefined);

const cut = Uint8Array.of(1);

const thrownBy = <T>(work: () => T): Error => {
  try {
    work();
  } catch (error) {
    assert.ok(Error.isError(error));

    return error;
  }

  return assert.fail("it threw nothing");
};

const placesIn = ({ stack = "" }: Error): ReadonlyArray<string> =>
  stack.match(/wasm-function\[\d+\]:0x[\da-f]+/gu) ?? [];

const placesOfTrap = async (): Promise<ReadonlyArray<string>> => {
  const { instance } = await WebAssembly.instantiate(await readBuilt("codec"), {});

  const codec = parse(
    object({ blood_alloc: callable(), check_open: callable(), check_encode: callable() }),
    { ...instance.exports },
  );

  const handle = codec.check_open();
  const at = codec.blood_alloc(cut.length, 16);

  return placesIn(thrownBy(() => codec.check_encode(handle, 0, at, cut.length)));
};

test("a trap in the codec arrives as it was, not as the trap of a later call", async () => {
  const blood = await loadBlood(schema);
  const trap = thrownBy(() => blood.encode(first.name, cut));
  const places = await placesOfTrap();

  assert.equal(trap.name, WebAssembly.RuntimeError.name);
  assert.ok(places.length > 1, "the trap has no place in the codec, so this test sees nothing");
  assert.deepEqual(placesIn(trap), places);
});

const calls: ReadonlyArray<readonly [string, (blood: Blood) => Answer | number]> = [
  ["recode", (blood) => blood.recode(first.name, cut)],
  ["rewrite", (blood) => blood.rewrite(first.name, cut)],
  ["read", (blood) => blood.read(first.name, cut)],
  ["load", (blood) => blood.load(cut, false)],
  ["encode", (blood) => blood.encode(first.name, cut)],
  ["sizeOf", (blood) => blood.sizeOf(0)],
];

for (const [name, call] of calls) {
  test(`a codec that trapped refuses ${name} and names the trap, and another one goes on`, async () => {
    const [lost, other] = [await loadBlood(schema), await loadBlood(schema)];
    const trap = thrownBy(() => lost.encode(first.name, cut));
    const refused = thrownBy(() => call(lost));

    assert.equal(refused.message, "the codec stopped and gets no more calls");
    assert.equal(refused.cause, trap);
    assert.equal(other.read(first.name, cut).kind, "unreadable");
  });
}
