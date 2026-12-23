import {
  type CoreInputKind,
  type CoreOutputKind,
  decodeCoreOutput,
  encodeCoreInput,
} from "@sanguine.build/proto/v1";

const alignment = 16;

export interface Core {
  /** Gives one encoded `CoreInput` to the core and returns its encoded `CoreOutput`. */
  readonly step: (input: Uint8Array) => Uint8Array;
}

/** The core stopped in the middle of an input. Everything it held is lost. */
export class CoreTrapped extends Error {
  override readonly name = "CoreTrapped";
}

/** One instance holds one canvas. `module` is `blood/dist/core.wasm`, compiled by the host. */
export async function openCore(module: WebAssembly.Module): Promise<Core> {
  const { exports } = await WebAssembly.instantiate(module, {});
  const { memory } = exports;

  if (!(memory instanceof WebAssembly.Memory)) {
    throw new TypeError("this is not the core: it has no memory");
  }

  const call = (name: string, ...args: ReadonlyArray<number | bigint>): unknown => {
    const found = exports[name];

    if (typeof found !== "function") {
      throw new TypeError(`this is not the core: it has no ${name}`);
    }

    return Reflect.apply(found, undefined, args);
  };

  const withBuffer = <T>(size: number, work: (at: number) => T): T => {
    const room = Math.max(size, 1);
    const at = Number(call("blood_alloc", room, alignment)) >>> 0;

    if (at === 0) {
      throw new RangeError(`the core has no room for ${size} bytes`);
    }

    const result = work(at);

    call("blood_free", at, room);

    return result;
  };

  const canvas = call("sanguine_open");

  if (typeof canvas !== "bigint") {
    throw new TypeError("this is not the core: it opened no canvas");
  }

  let trapped: CoreTrapped | undefined;

  const step = (input: Uint8Array): Uint8Array => {
    const size = withBuffer(input.length, (at) => {
      new Uint8Array(memory.buffer).set(input, at);

      return Number(call("sanguine_step", canvas, at, input.length)) >>> 0;
    });

    return withBuffer(size, (at) => {
      call("sanguine_output", canvas, at, size);

      return new Uint8Array(memory.buffer).slice(at, at + size);
    });
  };

  return {
    step: (input) => {
      if (trapped !== undefined) {
        throw trapped;
      }

      try {
        return step(input);
      } catch (error) {
        trapped = new CoreTrapped("the core stopped and gets no more inputs", { cause: error });
        throw trapped;
      }
    },
  };
}

/** One step with messages in place of bytes. */
export function ask(core: Core, kind: CoreInputKind): CoreOutputKind {
  const input = encodeCoreInput({ kind });

  if (!input.ok) {
    const { reason, field } = input.refusal;

    throw new RangeError(`the schema refuses this input: ${reason} in ${field}`);
  }

  const output = decodeCoreOutput(core.step(input.bytes));

  if (!output.ok) {
    const { reason, at } = output.refusal;

    throw new RangeError(`the core gave an unreadable output: ${reason} at byte ${at}`);
  }

  return output.value.kind;
}
