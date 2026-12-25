import {
  type CoreInputKind,
  type CoreOutputKind,
  decodeCoreOutput,
  encodeCoreInput,
} from "../gen/core.ts";
import { version } from "./version.ts";

type Opened = { readonly version: string };

/** Refuses a core that another version of this package opened. */
export function requireSameVersion(core: Opened): void {
  if (core.version !== version) {
    throw new Error(
      `@sanguine.build/core ${core.version} opened this canvas, but the client or the room needs ${version}. Install the same version of all @sanguine.build packages. If a lock file holds an old one, run "npm install" or "pnpm add" with NAME@VERSION for each.`,
    );
  }
}

export function encoded(core: Opened, kind: CoreInputKind): Uint8Array {
  requireSameVersion(core);

  const input = encodeCoreInput({ kind });

  if (!input.ok) {
    const { reason, field } = input.refusal;

    throw new RangeError(`the schema refuses this input: ${reason} in ${field}`);
  }

  return input.bytes;
}

export function decoded(bytes: Uint8Array): CoreOutputKind {
  const output = decodeCoreOutput(bytes);

  if (!output.ok) {
    const { reason, at } = output.refusal;

    throw new RangeError(`the core gave an unreadable output: ${reason} at byte ${at}`);
  }

  return output.value.kind;
}
