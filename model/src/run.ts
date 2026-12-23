import { encodeInput, quiet, readShown, readView, send } from "./core.ts";
import type { Core, Output } from "./core.ts";
import { damage } from "./damage.ts";
import type { Damage } from "./damage.ts";
import { decodeEntry, DropReason } from "./messages.ts";
import type { CanvasObject, CoreInputKind, Entry, Proposal, View } from "./messages.ts";
import { same } from "./values.ts";

export const strangeInputs = ["cut_short", "empty", "kind", "drop_reason", "copy"] as const;
export type StrangeInput = (typeof strangeInputs)[number];

export type DropAnswer = "forget" | "unavailable" | "tooLarge";

export type Op =
  | { readonly tag: "decide"; readonly proposals: readonly Proposal[] }
  | { readonly tag: "preview"; readonly proposals: readonly Proposal[] }
  | { readonly tag: "stored"; readonly headOff: number }
  | { readonly tag: "dropped"; readonly headOff: number; readonly answer: DropAnswer }
  | {
      readonly tag: "load";
      readonly proposals: readonly Proposal[];
      readonly damage: Damage;
      readonly afterOff: number;
    }
  | { readonly tag: "restart"; readonly landed: boolean; readonly chunk: number }
  | { readonly tag: "strange"; readonly what: StrangeInput };

/** An input on its way to a core. A strange one has bytes that no message describes. */
export interface Sent {
  readonly bytes: Uint8Array;
  readonly kind: CoreInputKind | null;
  readonly isDamaged: boolean;
}

export interface Work {
  readonly fresh: boolean;
  readonly inputs: readonly Sent[];
}

export interface Seen {
  readonly output: Output;
  readonly decided: View;
  readonly confirmed: View;
  readonly shown: readonly CanvasObject[];
}

export class Run<C extends Core> {
  readonly #open: () => C;
  core: C;
  log: readonly Uint8Array[] = [];
  open: readonly Uint8Array[] = [];
  forgotten: readonly Uint8Array[] = [];

  constructor(open: () => C) {
    this.#open = open;
    this.core = open();
  }

  plan(op: Op): Work {
    switch (op.tag) {
      case "decide":
      case "preview":
        return one({ case: op.tag, value: { proposals: op.proposals } });
      case "stored":
        return one({ case: "stored", value: { head: this.#head(op.headOff) } });
      case "dropped": {
        const reason = DropReason[op.answer];
        return one({ case: "dropped", value: { head: this.#head(op.headOff), reason } });
      }
      case "load": {
        const good = this.#elsewhere(op.proposals);
        const entries = damage(good, op.damage);
        const isDamaged = !same(entries, damage(good, "none"));
        const after = Math.max(0, this.log.length + op.afterOff);
        return { fresh: false, inputs: [{ ...load(after, entries), isDamaged }] };
      }
      case "restart": {
        const landed = this.open.length > 0 ? this.open : this.forgotten;
        const log = op.landed ? [...this.log, ...landed] : this.log;
        return { fresh: true, inputs: chunks(log, op.chunk) };
      }
      case "strange":
        return { fresh: false, inputs: [this.#strange(op.what)] };
    }
  }

  restart(): Seen {
    this.core = this.#open();
    this.log = [];
    this.open = [];
    this.forgotten = [];
    return this.look(quiet);
  }

  send({ bytes, kind }: Sent): Seen {
    const { output, entries } = send(this.core, bytes);
    if (output.fault === null && kind) {
      if (kind.case === "load") this.log = [...this.log, ...kind.value.entries];
      if (kind.case === "stored") this.log = [...this.log, ...entries];
      if (kind.case !== "preview") {
        const isForgotten =
          kind.case === "dropped" && kind.value.reason === DropReason.forget;
        this.forgotten = isForgotten ? this.open : [];
        this.open = output.toStore ? entries : [];
      }
    }
    return this.look(output);
  }

  look(output: Output): Seen {
    return {
      output,
      decided: readView(this.core, "decided"),
      confirmed: readView(this.core, "confirmed"),
      shown: readShown(this.core),
    };
  }

  #head(off: number): number {
    return Math.max(1, this.log.length + this.open.length + off);
  }

  #elsewhere(proposals: readonly Proposal[]): readonly Entry[] {
    const other = this.#open();
    send(other, load(0, this.log).bytes);
    const decide = encodeInput({ case: "decide", value: { proposals } });
    return send(other, decide).output.toStore?.entries ?? [];
  }

  #strange(what: StrangeInput): Sent {
    const head = this.#head(0);
    const bytes = {
      cut_short: () =>
        encodeInput({ case: "dropped", value: { head, reason: DropReason.forget } }).slice(0, -1),
      empty: () => new Uint8Array(),
      kind: () => new Uint8Array([0xa0, 0x06, 0x01]),
      drop_reason: () => encodeInput({ case: "dropped", value: { head, reason: 99 } }),
      copy: () => encodeInput({ case: "read", value: { copy: 99 } }),
    }[what]();
    return { bytes, kind: null, isDamaged: true };
  }
}

const one = (kind: CoreInputKind): Work => ({
  fresh: false,
  inputs: [{ bytes: encodeInput(kind), kind, isDamaged: false }],
});

const load = (after: number, entries: readonly Uint8Array[]): Sent => {
  const kind = { case: "load", value: { after, entries } } as const;
  return { bytes: encodeInput(kind), kind, isDamaged: false };
};

const chunks = (log: readonly Uint8Array[], size: number): readonly Sent[] => {
  if (size === 0) return [load(0, log)];
  const loads: Sent[] = [];
  for (let at = 0; at < log.length; at += size) loads.push(load(at, log.slice(at, at + size)));
  return loads;
};

export const entriesOf = (log: readonly Uint8Array[]): readonly Entry[] =>
  log.map((bytes) => {
    const entry = decodeEntry(bytes);
    if (entry.ok) return entry.value;
    throw new Error(`the log has an entry that cannot be read: ${entry.refusal.reason}`);
  });
