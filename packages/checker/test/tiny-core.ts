/** What the tiny core does with an input. */
export type Habit = "stops" | "takes 512 MiB" | "never answers";

const [i32, i64] = [0x7f, 0x7e];

const bodies: Record<Habit, Array<number>> = {
  // unreachable
  stops: [0x00],
  // memory.grow by 8192 pages, drop, i32.const 1
  "takes 512 MiB": [0x41, 0x80, 0xc0, 0x00, 0x40, 0x00, 0x1a, 0x41, 0x01],
  // loop, br 0, end, unreachable
  "never answers": [0x03, 0x40, 0x0c, 0x00, 0x0b, 0x00],
};

const listed = (items: ReadonlyArray<ReadonlyArray<number>>): Array<number> => [
  items.length,
  ...items.flat(),
];

const sized = (bytes: ReadonlyArray<number>): Array<number> => {
  if (bytes.length > 127) {
    return [(bytes.length % 128) + 128, Math.floor(bytes.length / 128), ...bytes];
  }

  return [bytes.length, ...bytes];
};

const section = (id: number, items: ReadonlyArray<ReadonlyArray<number>>): Array<number> => [
  id,
  ...sized(listed(items)),
];

const text = (name: string): Array<number> => sized([...new TextEncoder().encode(name)]);

/** A module with the exports of the core that does one thing with every input. */
export function tinyCore(habit: Habit): Promise<WebAssembly.Module> {
  const functions = [
    { name: "__wasm_call_ctors", takes: [], gives: [], body: [] },
    { name: "blood_alloc", takes: [i32, i32], gives: [i32], body: [0x41, 0x80, 0x08] },
    { name: "blood_free", takes: [i32, i32], gives: [], body: [] },
    { name: "sanguine_open", takes: [], gives: [i64], body: [0x42, 0x01] },
    { name: "sanguine_step", takes: [i64, i32, i32], gives: [i32], body: bodies[habit] },
    { name: "sanguine_output", takes: [i64, i32, i32], gives: [], body: [] },
  ];

  return WebAssembly.compile(
    new Uint8Array([
      ...[0x00, 0x61, 0x73, 0x6d, 0x01, 0x00, 0x00, 0x00],
      ...section(
        1,
        functions.map(({ takes, gives }) => [0x60, ...sized(takes), ...sized(gives)]),
      ),
      ...section(
        3,
        functions.map((_, index) => [index]),
      ),
      ...section(5, [[0x00, 0x01]]),
      ...section(7, [
        [...text("memory"), 0x02, 0x00],
        ...functions.map(({ name }, index) => [...text(name), 0x00, index]),
      ]),
      ...section(
        10,
        functions.map(({ body }) => sized([0x00, ...body, 0x0b])),
      ),
    ]),
  );
}
