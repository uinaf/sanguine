import { instance, is, object } from "valibot";

const sections = { imports: 2, globals: 6, exports: 7, code: 10 } as const;
const allocator = "blood_alloc";
const counter = "bench_allocations";
const kinds = { function: 0, global: 3 } as const;
const words = { end: 0x0b, getGlobal: 0x23, setGlobal: 0x24 } as const;
const long = { type: 0x7e, value: 0x42, add: 0x7c } as const;
const isMutable = 1;

const anyNumber = "(?:[89a-f].)*[0-7].";

const allocatorForm = new RegExp(
  [
    "^01017f",
    `02404100 2802(?<latch>${anyNumber}) 2202410371450d00`,
    String.raw`41004102 3602\k<latch> 000b`,
    String.raw`4100200241 0172 3602\k<latch>`,
    `20002001 10(?<called>${anyNumber}) 2101`,
    String.raw`41004100 2802\k<latch> 417e71 3602\k<latch>`,
    "20010b$",
  ]
    .join("")
    .replaceAll(" ", ""),
  "u",
);

const Exports = object({
  [counter]: instance(WebAssembly.Global),
  memory: instance(WebAssembly.Memory),
});

type Section = { id: number; body: Uint8Array };

class Reader {
  readonly #bytes: Uint8Array;
  #at: number;

  constructor(bytes: Uint8Array, at = 0) {
    this.#bytes = bytes;
    this.#at = at;
  }

  isAtEnd(): boolean {
    return this.#at >= this.#bytes.length;
  }

  byte(): number {
    const value = this.#bytes[this.#at];

    if (value === undefined) {
      throw new RangeError("the WebAssembly file ends too early");
    }

    this.#at += 1;

    return value;
  }

  number(): number {
    let value = 0;
    let factor = 1;

    for (;;) {
      const byte = this.byte();

      value += (byte % 128) * factor;
      factor *= 128;

      if (byte < 128) {
        return value;
      }
    }
  }

  piece(length: number): Uint8Array {
    const start = this.#at;

    this.#at += length;

    return this.#bytes.subarray(start, this.#at);
  }

  rest(): Uint8Array {
    return this.#bytes.subarray(this.#at);
  }
}

function writeNumber(value: number): Array<number> {
  return value < 128 ? [value] : [(value % 128) + 128, ...writeNumber(Math.floor(value / 128))];
}

const joinBytes = (parts: ReadonlyArray<Uint8Array | ReadonlyArray<number>>): Uint8Array =>
  new Uint8Array(Buffer.concat(parts.map((part) => Uint8Array.from(part))));

function readSections(file: Uint8Array): Array<Section> {
  const reader = new Reader(file, 8);
  const found: Array<Section> = [];

  while (!reader.isAtEnd()) {
    found.push({ id: reader.byte(), body: reader.piece(reader.number()) });
  }

  return found;
}

function findFunction(exports: Uint8Array, name: string): number | undefined {
  const reader = new Reader(exports);

  for (let left = reader.number(); left > 0; left -= 1) {
    const found = new TextDecoder().decode(reader.piece(reader.number()));
    const kind = reader.byte();
    const index = reader.number();

    if (found === name && kind === kinds.function) {
      return index;
    }
  }

  return undefined;
}

function findCalled(body: Uint8Array): number {
  const { called } = allocatorForm.exec(Buffer.from(body).toString("hex"))?.groups ?? {};

  if (called === undefined) {
    throw new Error(`${allocator} has a new form. The bench cannot count the allocations`);
  }

  return new Reader(Buffer.from(called, "hex")).number();
}

function addToList(body: Uint8Array, item: ReadonlyArray<number>): Uint8Array {
  const reader = new Reader(body);
  const count = reader.number();

  return joinBytes([writeNumber(count + 1), reader.rest(), item]);
}

function countCalls(code: Uint8Array, start: number, global: number): Uint8Array {
  const reader = new Reader(code);
  const bodies: Array<Uint8Array> = [];

  for (let left = reader.number(); left > 0; left -= 1) {
    bodies.push(reader.piece(reader.number()));
  }

  const target = findCalled(bodies[start] ?? new Uint8Array());

  const changed = bodies.map((body, index) => {
    if (index !== target) {
      return body;
    }

    const inside = new Reader(body);
    const locals: Array<number> = [];

    for (let left = inside.number(); left > 0; left -= 1) {
      locals.push(...writeNumber(inside.number()), inside.byte());
    }

    return joinBytes([
      writeNumber(new Reader(body).number()),
      locals,
      [words.getGlobal, ...writeNumber(global), long.value, 1, long.add],
      [words.setGlobal, ...writeNumber(global)],
      inside.rest(),
    ]);
  });

  return joinBytes([
    writeNumber(changed.length),
    ...changed.flatMap((body) => [writeNumber(body.length), body]),
  ]);
}

/** Gives a copy of the core that counts each new block of its memory. Other files stay the same. */
export function addCounter(file: Uint8Array): Uint8Array {
  const parts = readSections(file);
  const bodyOf = (id: number) => parts.find((part) => part.id === id)?.body;
  const [exports, globals] = [bodyOf(sections.exports), bodyOf(sections.globals)];
  const start = exports && findFunction(exports, allocator);

  if (start === undefined) {
    return file;
  }

  if (globals === undefined || bodyOf(sections.imports) !== undefined) {
    throw new Error("the core has a new form. The bench cannot count the allocations");
  }

  const global = new Reader(globals).number();
  const name = [...new TextEncoder().encode(counter)];

  const change = ({ id, body }: Section): Uint8Array => {
    switch (id) {
      case sections.globals:
        return addToList(body, [long.type, isMutable, long.value, 0, words.end]);
      case sections.exports:
        return addToList(body, [name.length, ...name, kinds.global, ...writeNumber(global)]);
      case sections.code:
        return countCalls(body, start, global);
      default:
        return body;
    }
  };

  return joinBytes([
    file.subarray(0, 8),
    ...parts.flatMap((part) => {
      const body = change(part);

      return [[part.id, ...writeNumber(body.length)], body];
    }),
  ]);
}

export type CoreWork = { allocations: number; peakKiB: number };

export type Cores = {
  /** What the cores did since the last `forget`. */
  look: () => CoreWork;
  /** The memory of all of them together. */
  memoryKiB: () => number;
  forget: () => void;
};

/** Counts in every core that this process compiles from now on. Call it before the product runs. */
export function watchCores(): Cores {
  const seen: Array<{ allocations: WebAssembly.Global; memory: WebAssembly.Memory }> = [];
  const { compile, instantiate } = WebAssembly;

  WebAssembly.compile = (bytes) =>
    compile(
      new Uint8Array(
        addCounter(
          ArrayBuffer.isView(bytes)
            ? new Uint8Array(bytes.buffer, bytes.byteOffset, bytes.byteLength)
            : new Uint8Array(bytes),
        ),
      ),
    );

  const watched = async (source: WebAssembly.Module, imports?: WebAssembly.Imports) => {
    const made = await instantiate(source, imports);

    if (is(Exports, made.exports)) {
      seen.push({ allocations: made.exports[counter], memory: made.exports.memory });
    }

    return made;
  };

  Object.defineProperty(WebAssembly, "instantiate", { value: watched });

  return {
    look: () => ({
      allocations: seen.reduce((sum, { allocations }) => sum + Number(allocations.value), 0),
      peakKiB: Math.max(0, ...seen.map(({ memory }) => memory.buffer.byteLength / 1024)),
    }),
    memoryKiB: () => seen.reduce((sum, { memory }) => sum + memory.buffer.byteLength / 1024, 0),
    forget: () => {
      seen.length = 0;
    },
  };
}
