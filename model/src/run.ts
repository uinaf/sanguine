import { encodeInput, quiet, readPage, readShown, readView, send } from "./core.ts";
import type { Core, CopyName, CopyView, Output } from "./core.ts";
import { damage, strangeField } from "./damage.ts";
import type { Damage } from "./damage.ts";
import { decodeEntry, DropReason } from "./messages.ts";
import type { CanvasObject, CoreInputKind, Entry, Fault, Proposal } from "./messages.ts";
import { same } from "./values.ts";

export const strangeInputs = [
  "cut_short",
  "empty",
  "kind",
  "drop_reason",
  "copy",
  "unknown_field",
  "unknown_field_beside_the_edit",
  "entry_of_no_bytes",
  "entry_of_too_many_bytes",
] as const;

export type StrangeInput = (typeof strangeInputs)[number];

/** Ways to ask for a page that is not the next one. Each must give the fault readInterrupted. */
export const badTurns = [
  "no_start",
  "past_the_end",
  "skipped",
  "other_copy",
  "interrupted",
] as const;

const mostPages = 100_000;

export type BadTurn = (typeof badTurns)[number];

export type DropAnswer = "forget" | "unavailable" | "tooLarge";

export type Op =
  | { readonly tag: "decide"; readonly proposals: ReadonlyArray<Proposal> }
  | { readonly tag: "preview"; readonly proposals: ReadonlyArray<Proposal> }
  | { readonly tag: "stored"; readonly headOff: number }
  | { readonly tag: "dropped"; readonly headOff: number; readonly answer: DropAnswer }
  | {
      readonly tag: "load";
      readonly proposals: ReadonlyArray<Proposal>;
      readonly damage: Damage;
      readonly afterOff: number;
    }
  | { readonly tag: "restart"; readonly landed: boolean; readonly chunk: number }
  | { readonly tag: "strange"; readonly what: StrangeInput }
  | { readonly tag: "read"; readonly copy: CopyName; readonly turn: BadTurn };

/** An input on its way to a core. A strange one has bytes that no message describes. */
export interface Sent {
  readonly bytes: Uint8Array;
  readonly kind: CoreInputKind | null;
  readonly isDamaged: boolean;
}

export interface Work {
  readonly fresh: boolean;
  readonly inputs: ReadonlyArray<Sent>;
}

export interface Seen {
  readonly output: Output;
  readonly decided: CopyView;
  readonly confirmed: CopyView;
  readonly shown: ReadonlyArray<CanvasObject>;
}

export interface OutOfTurn {
  readonly fault: Fault | null;
  /** True when the page before said that more follows. */
  readonly more: boolean;
  readonly seen: Seen;
}

export class Run<C extends Core> {
  readonly #open: () => C;
  core: C;
  log: ReadonlyArray<Uint8Array> = [];
  open: ReadonlyArray<Uint8Array> = [];
  forgotten: ReadonlyArray<Uint8Array> = [];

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
      case "read":
        return { fresh: false, inputs: [] };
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
      if (kind.case === "load") {
        this.log = [...this.log, ...kind.value.entries];
      }

      if (kind.case === "stored") {
        this.log = [...this.log, ...entries];
      }

      if (kind.case !== "preview") {
        const isForgotten = kind.case === "dropped" && kind.value.reason === DropReason.forget;
        this.forgotten = isForgotten ? this.open : [];
        this.open = output.toStore ? entries : [];
      }
    }

    return this.look(output);
  }

  /** Ends with the wrong page and gives the answer to it. */
  readOutOfTurn(copy: CopyName, turn: BadTurn): OutOfTurn {
    const other = copy === "shown" ? "confirmed" : "shown";

    const hasMore = (page: number): boolean => {
      const reply = readPage(this.core, copy, page);

      return reply.tag === "page" && reply.page.more;
    };

    if (turn === "no_start") {
      send(this.core, this.#strange("empty").bytes);
    }

    let more = turn !== "no_start" && hasMore(0);
    let next = 1;

    while (more && next < mostPages && turn === "past_the_end") {
      more = hasMore(next);
      next += 1;
    }

    if (turn === "skipped") {
      next = 2;
    }

    if (turn === "interrupted") {
      send(this.core, this.#strange("empty").bytes);
    }

    const last = readPage(this.core, turn === "other_copy" ? other : copy, next);
    const fault = last.tag === "fault" ? last.fault : null;

    return { fault, more, seen: this.look(quiet) };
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

  #elsewhere(proposals: ReadonlyArray<Proposal>): ReadonlyArray<Entry> {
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
      kind: () => strangeField,
      drop_reason: () => encodeInput({ case: "dropped", value: { head, reason: 99 } }),
      copy: () => encodeInput({ case: "read", value: { copy: 99, page: 0 } }),
      unknown_field: () =>
        encodeInput({ case: "decide", value: { proposals: [], unknown: strangeField } }),
      unknown_field_beside_the_edit: () => {
        const edit = { clientId: "A", number: 1, digest: new Uint8Array(32), changes: [] };
        const author = { id: "ann", unknown: strangeField };
        const proposals = [{ author, oldestOpenEdit: 1, edit }];

        return encodeInput({ case: "preview", value: { proposals } });
      },
      entry_of_no_bytes: () => loadOf(0),
      entry_of_too_many_bytes: () => loadOf(8 * 1024 * 1024 + 1),
    }[what]();

    return { bytes, kind: null, isDamaged: true };
  }
}

const one = (kind: CoreInputKind): Work => ({
  fresh: false,
  inputs: [{ bytes: encodeInput(kind), kind, isDamaged: false }],
});

const loadOf = (entryBytes: number): Uint8Array => {
  const varint = (value: number): ReadonlyArray<number> =>
    value < 128 ? [value] : [(value & 127) | 128, ...varint(value >>> 7)];

  const entry = [0x12, ...varint(entryBytes)];
  const start = [0x0a, ...varint(entry.length + entryBytes), ...entry];
  const bytes = new Uint8Array(start.length + entryBytes);
  bytes.set(start);

  return bytes;
};

const load = (after: number, entries: ReadonlyArray<Uint8Array>): Sent => {
  const kind = { case: "load", value: { after, entries } } as const;

  return { bytes: encodeInput(kind), kind, isDamaged: false };
};

const chunks = (log: ReadonlyArray<Uint8Array>, size: number): ReadonlyArray<Sent> => {
  if (size === 0) {
    return [load(0, log)];
  }

  const loads: Array<Sent> = [];

  for (let at = 0; at < log.length; at += size) {
    loads.push(load(at, log.slice(at, at + size)));
  }

  return loads;
};

export const entriesOf = (log: ReadonlyArray<Uint8Array>): ReadonlyArray<Entry> =>
  log.map((bytes) => {
    const entry = decodeEntry(bytes);

    if (entry.ok) {
      return entry.value;
    }

    throw new Error(`the log has an entry that cannot be read: ${entry.refusal.reason}`);
  });
