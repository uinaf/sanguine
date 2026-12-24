import { decodeEntry, encodeEntry } from "@sanguine.build/proto/v1";
import { bigint, function_ as callable, object, parse } from "valibot";
import { expect, test } from "vite-plus/test";

import { readBuilt } from "../../../tools/built.ts";
import {
  type CoreInputKind,
  decodeCoreOutput,
  encodeCoreInput,
  encodeCoreOutput,
} from "../gen/core.ts";
import { type Core, openCore } from "../src/core.ts";
import { create, decide, dropped, edit, set, stored } from "./words.ts";

const module = await WebAssembly.compile(await readBuilt("core"));
const large = "large ".repeat(5000);
const huge = "huge ".repeat(13_000);

const bytesOf = (kind: CoreInputKind): Uint8Array => {
  const input = encodeCoreInput({ kind });

  if (!input.ok) {
    throw new Error(input.refusal.reason);
  }

  return input.bytes;
};

const isSame = (one: Uint8Array, other: ReturnType<typeof encodeEntry>): boolean =>
  other.ok && Buffer.compare(one, other.bytes) === 0;

const compareWithOtherCodec = (output: Uint8Array): string => {
  const read = decodeCoreOutput(output);

  if (!read.ok) {
    return `unreadable: ${read.refusal.reason}`;
  }

  const { kind } = read.value;

  const strange = (kind.case === "toStore" ? kind.value.entries : []).filter((entry) => {
    const stands = decodeEntry(entry);

    return !stands.ok || !isSame(entry, encodeEntry(stands.value));
  });

  return strange.length === 0 && isSame(output, encodeCoreOutput(read.value))
    ? kind.case
    : `${kind.case} with other bytes in it`;
};

const give = (core: Core, ...inputs: ReadonlyArray<Uint8Array>) =>
  inputs.map((input) => core.step(input));

const saved = ["toStore", "released"];

const save = (name: string, text: string, head: number) => [
  bytesOf(decide(edit(name, "ann", [create(name, { text })]))),
  bytesOf(stored(head)),
];

test.for([
  ["a large one", large],
  ["one that is too large to keep its room", huge],
])("a small answer after %s holds nothing of it", async ([, text = ""]) => {
  const core = await openCore(module);
  const before = give(core, ...save("A1/x", text, 1));
  const after = give(core, ...save("A2/x", "a", 2));

  expect([...before, ...after].map(compareWithOtherCodec)).toEqual([...saved, ...saved]);
  expect(Math.min(...before.map(({ length }) => length))).toBeGreaterThan(20_000);
  expect(Math.max(...after.map(({ length }) => length))).toBeLessThan(500);
});

test("an answer after a refused edit holds nothing of the one before it", async () => {
  const core = await openCore(module);
  const refused = bytesOf(decide(edit("A2/x", "ann", [set("none", "text", large)])));
  const outputs = give(core, ...save("A1/x", large, 1), refused, ...save("A3/x", "a", 2));

  expect(outputs.map(compareWithOtherCodec)).toEqual([...saved, "released", ...saved]);
  expect(outputs.slice(2).every(({ length }) => length < 500)).toBe(true);
});

test("an answer after a fault or a dropped group holds nothing of the one before it", async () => {
  const core = await openCore(module);
  const [group = new Uint8Array()] = save("A1/x", large, 1);
  const drop = bytesOf(dropped(1, "unavailable"));
  const outputs = give(core, group, group, drop, Uint8Array.of(255), ...save("A2/x", "a", 1));

  expect(outputs.map(compareWithOtherCodec)).toEqual([
    ...["toStore", "fault", "released", "fault"],
    ...saved,
  ]);
  expect(outputs.slice(1).every(({ length }) => length < 500)).toBe(true);
});

const Calls = object({
  memory: object({ buffer: object({}) }),
  __wasm_call_ctors: callable(),
  blood_alloc: callable(),
  sanguine_open: callable(),
  sanguine_step: callable(),
  sanguine_output: callable(),
});

test("a core that trapped gives no answer any more, not even the last one", async () => {
  const { exports } = await WebAssembly.instantiate(module, {});
  const core = parse(Calls, { ...exports });

  core.__wasm_call_ctors();

  const canvas = parse(bigint(), core.sanguine_open());
  const at = Number(core.blood_alloc(1024, 16));
  const length = Number(core.sanguine_step(canvas, at, 0));

  expect(() => core.sanguine_output(canvas, at, length + 1)).toThrow(WebAssembly.RuntimeError);
  expect(() => core.sanguine_output(canvas, at, length)).toThrow(WebAssembly.RuntimeError);
  expect(() => core.sanguine_step(canvas, at, 0)).toThrow(WebAssembly.RuntimeError);
});
