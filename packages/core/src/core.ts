import {
  type CoreInputKind,
  type CoreOutputKind,
  decodeCoreOutput,
  encodeCoreInput,
} from "../gen/core.ts";
import { bigint, function_ as callable, instance, object, parse } from "valibot";
import { version } from "./version.ts";

export { formatIn } from "./format.ts";

export { version } from "./version.ts";

export {
  type Numbered,
  savedEditIn,
  settledIn,
  type WrittenObject,
  withWriters,
} from "./entries.ts";

export { DropReason, Fault, maxBytes, maxItems, StateCopy } from "../gen/core.ts";

export type { CoreInputKind, CoreOutputKind, Proposal, Released } from "../gen/core.ts";

const alignment = 16;

const Exports = object({
  memory: instance(WebAssembly.Memory),
  __wasm_call_ctors: callable(),
  blood_alloc: callable(),
  blood_free: callable(),
  sanguine_open: callable(),
  sanguine_step: callable(),
  sanguine_output: callable(),
});

export interface Core {
  /** The version of the package that opened it. `ask` takes only a core of its own version. */
  readonly version: string;
  /** Gives one encoded `CoreInput` to the core and returns its encoded `CoreOutput`. */
  readonly step: (input: Uint8Array) => Uint8Array;
}

/** The core stopped in the middle of an input. Everything it held is lost. */
export class CoreTrapped extends Error {
  override readonly name = "CoreTrapped";
}

/** The core took more memory than its host allows. It gets no more inputs. */
export class CoreTooLarge extends Error {
  override readonly name = "CoreTooLarge";
}

/**
 * One instance holds one canvas. `module` is `blood/dist/core.wasm`, compiled by the host. The memory
 * is measured after each input, so one input can still go above `mostBytes`.
 */
export async function openCore(
  module: WebAssembly.Module,
  mostBytes = Number.POSITIVE_INFINITY,
): Promise<Core> {
  const core = parse(Exports, { ...(await WebAssembly.instantiate(module, {})).exports });

  core.__wasm_call_ctors();

  const canvas = parse(bigint(), core.sanguine_open());

  const withBuffer = <T>(size: number, work: (at: number) => T): T => {
    const room = Math.max(size, 1);
    const at = Number(core.blood_alloc(room, alignment)) >>> 0;

    if (at === 0) {
      throw new RangeError(`the core has no room for ${size} bytes`);
    }

    const result = work(at);

    core.blood_free(at, room);

    return result;
  };

  let trapped: CoreTrapped | CoreTooLarge | undefined;

  const step = (input: Uint8Array): Uint8Array => {
    const size = withBuffer(input.length, (at) => {
      new Uint8Array(core.memory.buffer).set(input, at);

      return Number(core.sanguine_step(canvas, at, input.length)) >>> 0;
    });

    return withBuffer(size, (at) => {
      core.sanguine_output(canvas, at, size);

      return new Uint8Array(core.memory.buffer).slice(at, at + size);
    });
  };

  return {
    version,
    step: (input) => {
      if (trapped !== undefined) {
        throw trapped;
      }

      let output: Uint8Array;

      try {
        output = step(input);
      } catch (error) {
        trapped = new CoreTrapped("the core stopped and gets no more inputs", { cause: error });
        throw trapped;
      }

      const { byteLength } = core.memory.buffer;

      if (byteLength > mostBytes) {
        trapped = new CoreTooLarge(`the core has ${byteLength} bytes and may have ${mostBytes}`);
        throw trapped;
      }

      return output;
    },
  };
}

function encoded(kind: CoreInputKind, opened: string): Uint8Array {
  if (opened !== version) {
    throw new Error(
      `@sanguine.build/core ${opened} opened this canvas, but the client or the room needs ${version}. Install the same version of all @sanguine.build packages. If a lock file holds an old one, run "npm install" or "pnpm add" with NAME@VERSION for each.`,
    );
  }

  const input = encodeCoreInput({ kind });

  if (!input.ok) {
    const { reason, field } = input.refusal;

    throw new RangeError(`the schema refuses this input: ${reason} in ${field}`);
  }

  return input.bytes;
}

function decoded(bytes: Uint8Array): CoreOutputKind {
  const output = decodeCoreOutput(bytes);

  if (!output.ok) {
    const { reason, at } = output.refusal;

    throw new RangeError(`the core gave an unreadable output: ${reason} at byte ${at}`);
  }

  return output.value.kind;
}

/** One step with messages in place of bytes. */
export const ask = (core: Core, kind: CoreInputKind): CoreOutputKind =>
  decoded(core.step(encoded(kind, core.version)));

/** The same for a core that is not in this thread. */
export const askAway = async (
  core: { readonly version: string; readonly step: (input: Uint8Array) => Promise<Uint8Array> },
  kind: CoreInputKind,
): Promise<CoreOutputKind> => decoded(await core.step(encoded(kind, core.version)));
