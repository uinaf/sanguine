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

export interface Line {
  readonly bytes: Uint8Array;
  readonly entry: Entry;
}

export interface Lines {
  readonly after: number;
  readonly lines: readonly Line[];
}

export interface Output {
  readonly toStore: Lines | null;
  readonly answers: readonly Answer[];
  readonly toSend: Lines | null;
  readonly fault: Fault | null;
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

export const send = (core: Core, input: Uint8Array): Output => {
  const output = ask(core, input);
  switch (output.case) {
    case "done":
      return quiet;
    case "toStore": {
      const { expectedHead, entries } = output.value;
      return { ...quiet, toStore: linesOf(expectedHead, entries) };
    }
    case "released": {
      const { answers, toSend } = output.value;
      return {
        ...quiet,
        answers,
        toSend: toSend ? linesOf(toSend.after, toSend.entries) : null,
      };
    }
    case "fault":
      return { ...quiet, fault: output.value };
    case "view":
    case "shown":
    case "unknown":
      throw new Error(`an input got the output ${output.case}`);
  }
};

const linesOf = (after: number, entries: readonly Uint8Array[]): Lines => ({
  after,
  lines: entries.map((bytes) => {
    const entry = decodeEntry(bytes);
    if (entry.ok) return { bytes, entry: entry.value };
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
