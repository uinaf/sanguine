import { function_ as callable, instance, object, parse } from "valibot";
import { expect, test } from "vite-plus/test";

import { addCounter } from "../allocations.ts";

const name = (text: string) => [text.length, ...new TextEncoder().encode(text)];
const section = (id: number, body: Array<number>) => [id, body.length, ...body];
const body = (code: Array<number>) => [code.length, ...code];

function build(entry: string, globals = section(6, [1, 0x7f, 0, 0x41, 0, 0x0b])): Uint8Array {
  return new Uint8Array([
    ...[0, 0x61, 0x73, 0x6d, 1, 0, 0, 0],
    ...section(1, [1, 0x60, 2, 0x7f, 0x7f, 1, 0x7f]),
    ...section(3, [3, 0, 0, 0]),
    ...section(5, [1, 0, 1]),
    ...globals,
    ...section(7, [3, ...name(entry), 0, 0, ...name("other"), 0, 2, ...name("memory"), 2, 0]),
    ...section(10, [
      3,
      ...body([0, 0x20, 0, 0x20, 1, 0x10, 1, 0x0b]),
      ...body([1, 1, 0x7f, 0x20, 0, 0x20, 1, 0x6a, 0x0b]),
      ...body([0, 0x20, 0, 0x20, 1, 0x10, 1, 0x20, 1, 0x10, 1, 0x0b]),
    ]),
  ]);
}

const Core = object({
  blood_alloc: callable(),
  other: callable(),
  bench_allocations: instance(WebAssembly.Global),
});

async function open(file: Uint8Array) {
  const module = await WebAssembly.compile(new Uint8Array(addCounter(file)));
  const core = parse(Core, new WebAssembly.Instance(module).exports);

  return {
    alloc: () => Number(core.blood_alloc(3, 4)),
    other: () => Number(core.other(3, 4)),
    count: () => Number(core.bench_allocations.value),
  };
}

test("counts each new block, also from inside the core, and changes no answer", async () => {
  const core = await open(build("blood_alloc"));

  expect(core.count()).toBe(0);
  expect(core.alloc()).toBe(7);
  expect(core.count()).toBe(1);
  expect(core.other()).toBe(11);
  expect(core.count()).toBe(3);
});

test("leaves a file that is not a core as it is", () => {
  const file = build("something_else");

  expect(addCounter(file)).toBe(file);
});

test("refuses a core that it cannot count", () => {
  expect(() => addCounter(build("blood_alloc", []))).toThrow("the core has a new form");
});
