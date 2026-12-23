import { decodeTree, type Parsed } from "./tree.ts";
import { CouldNotRun } from "../../exit.ts";

export type Parser = {
  source: (bytes: Uint8Array) => Parsed;
  manifest: (bytes: Uint8Array) => Parsed;
};

const alignment = 16;

export async function loadParser(wasm: Uint8Array<ArrayBuffer>): Promise<Parser> {
  const module = await WebAssembly.compile(wasm);

  const parse = (name: string, bytes: Uint8Array): Parsed => {
    const { exports } = new WebAssembly.Instance(module, {});
    const memory = exports["memory"];

    if (!(memory instanceof WebAssembly.Memory)) {
      throw new CouldNotRun("the parser has no memory");
    }

    const call = (which: string, ...args: Array<number | bigint>): bigint => {
      const found = exports[which];

      if (!(found instanceof Function)) {
        throw new CouldNotRun(`the parser has no function ${which}`);
      }

      return BigInt(found(...args) ?? 0);
    };

    const take = (length: number): number => {
      const pointer = Number(BigInt.asUintN(32, call("blood_alloc", length, alignment)));

      if (pointer === 0) {
        throw new CouldNotRun("the parser is out of memory");
      }

      return pointer;
    };

    const input = take(Math.max(bytes.length, 1));

    new Uint8Array(memory.buffer, input, bytes.length).set(bytes);

    const handle = call(name, input, bytes.length);
    const length = Number(call("read_tree", handle, 0, 0));
    const output = take(Math.max(length, 1));

    call("read_tree", handle, output, length);

    return decodeTree(new Uint8Array(memory.buffer, output, length).slice());
  };

  const guarded = (name: string, bytes: Uint8Array): Parsed => {
    try {
      return parse(name, bytes);
    } catch (error) {
      if (error instanceof WebAssembly.RuntimeError) {
        return { tag: "refused", at: 0, reason: `the parser stopped: ${error.message}` };
      }

      throw error;
    }
  };

  return {
    source: (bytes) => guarded("parse_source", bytes),
    manifest: (bytes) => guarded("parse_manifest", bytes),
  };
}
