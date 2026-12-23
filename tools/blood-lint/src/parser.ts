import {
  bigint,
  function_ as callable,
  instance,
  number,
  object,
  parse,
  pipe,
  transform,
  union,
} from "valibot";

import { decodeTree, type Parsed } from "./tree.ts";
import { CouldNotRun } from "../../exit.ts";

export type Parser = {
  source: (bytes: Uint8Array) => Parsed;
  manifest: (bytes: Uint8Array) => Parsed;
};

const alignment = 16;

const exported = object({
  memory: instance(WebAssembly.Memory),
  blood_alloc: callable(),
  parse_source: callable(),
  parse_manifest: callable(),
  read_tree: callable(),
});

const word = pipe(
  union([number(), bigint()]),
  transform((value) => Number(BigInt.asUintN(32, BigInt(value)))),
);

type Entry = "parse_source" | "parse_manifest";

function parseWith(module: WebAssembly.Module, entry: Entry, bytes: Uint8Array): Parsed {
  const { memory, ...calls } = parse(exported, new WebAssembly.Instance(module, {}).exports);

  const take = (length: number): number => {
    const pointer = parse(word, calls.blood_alloc(Math.max(length, 1), alignment));

    if (pointer === 0) {
      throw new CouldNotRun("the parser is out of memory");
    }

    return pointer;
  };

  const input = take(bytes.length);

  new Uint8Array(memory.buffer, input, bytes.length).set(bytes);

  const handle = calls[entry](input, bytes.length);
  const length = parse(word, calls.read_tree(handle, 0, 0));
  const output = take(length);

  calls.read_tree(handle, output, length);

  return decodeTree(new Uint8Array(memory.buffer, output, length).slice());
}

export async function loadParser(wasm: Uint8Array<ArrayBuffer>): Promise<Parser> {
  const module = await WebAssembly.compile(wasm);

  const guarded = (entry: Entry, bytes: Uint8Array): Parsed => {
    try {
      return parseWith(module, entry, bytes);
    } catch (error) {
      if (Error.isError(error) && error.name === WebAssembly.RuntimeError.name) {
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
