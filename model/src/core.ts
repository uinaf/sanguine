import { decodeCoreOutput, decodeEntry, encodeCoreInput, StateCopy } from "./messages.ts";
import type {
  Answer,
  CanvasObject,
  CoreInputKind,
  CoreOutputKind,
  Entry,
  Fault,
  View,
} from "./messages.ts";

/** Takes one encoded CoreInput and gives one encoded CoreOutput. */
export interface Core {
  readonly step: (input: Uint8Array) => Uint8Array;
}

export type OpenCore = () => Core;

export interface Entries {
  readonly after: number;
  readonly entries: readonly Entry[];
}

export interface Output {
  readonly toStore: Entries | null;
  readonly answers: readonly Answer[];
  readonly toSend: Entries | null;
  readonly fault: Fault | null;
}

/** Two correct cores can encode an entry in two ways, so its bytes are not part of the output. */
export interface Reply {
  readonly output: Output;
  readonly entries: readonly Uint8Array[];
}

export const encodeInput = (kind: CoreInputKind): Uint8Array => {
  const encoded = encodeCoreInput({ kind });
  if (encoded.ok) return encoded.bytes;
  const { reason, field } = encoded.refusal;
  throw new Error(`the schema refuses this input: ${reason} in ${field}`);
};

const ask = (core: Core, input: Uint8Array): CoreOutputKind => {
  const output = decodeCoreOutput(core.step(input));
  if (output.ok) return output.value.kind;
  throw new Error(`the output is not a message: ${output.refusal.reason} at ${output.refusal.at}`);
};

export const quiet: Output = { toStore: null, answers: [], toSend: null, fault: null };

export const send = (core: Core, input: Uint8Array): Reply => {
  const output = ask(core, input);
  switch (output.case) {
    case "done":
      return { output: quiet, entries: [] };
    case "toStore": {
      const { expectedHead, entries } = output.value;
      return { output: { ...quiet, toStore: readEntries(expectedHead, entries) }, entries };
    }
    case "released": {
      const { answers, toSend } = output.value;
      const entries = toSend?.entries ?? [];
      const sent = toSend && readEntries(toSend.after, entries);
      return { output: { ...quiet, answers, toSend: sent ?? null }, entries };
    }
    case "fault":
      return { output: { ...quiet, fault: output.value }, entries: [] };
    case "view":
    case "shown":
    case "unknown":
      throw new Error(`an input got the output ${output.case}`);
  }
};

const readEntries = (after: number, entries: readonly Uint8Array[]): Entries => ({
  after,
  entries: entries.map((bytes) => {
    const entry = decodeEntry(bytes);
    if (entry.ok) return entry.value;
    throw new Error(`an entry is not a message: ${entry.refusal.reason} at ${entry.refusal.at}`);
  }),
});

export const readView = (core: Core, copy: "confirmed" | "decided"): View => {
  const output = ask(core, encodeInput({ case: "read", value: { copy: StateCopy[copy] } }));
  if (output.case === "view") return output.value;
  throw new Error(`a read got the output ${output.case}`);
};

export const readShown = (core: Core): readonly CanvasObject[] => {
  const output = ask(core, encodeInput({ case: "read", value: { copy: StateCopy.shown } }));
  if (output.case === "shown") return output.value.objects;
  throw new Error(`a read got the output ${output.case}`);
};
