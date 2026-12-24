import {
  CopyReader,
  encodeInput,
  itemsOf,
  quiet,
  readPage,
  readShown,
  readView,
  send,
} from "./core.ts";
import type { Core, CopyName, CopyView, Output, Page } from "./core.ts";
import { damage, strangeField } from "./damage.ts";
import type { Damage } from "./damage.ts";
import { RuleBroken } from "./failure.ts";
import { decodeEntry, DropReason, encodeEntry, Fault, StateCopy } from "./messages.ts";
import type { CanvasObject, ClientRecord, CoreInputKind, Entry, Proposal } from "./messages.ts";
import { aboveCounts, inputAbove } from "./raw.ts";
import { findDifference, same, valueOf } from "./values.ts";

export const strangeInputs = [
  "cut_short",
  "empty",
  "kind",
  "drop_reason",
  "copy",
  "unknown_in_input",
  "unknown_in_load",
  "unknown_in_decide",
  "unknown_in_stored",
  "unknown_in_dropped",
  "unknown_in_preview",
  "unknown_in_read",
  "unknown_in_proposal",
  "unknown_in_author",
  "unknown_in_shown_proposal",
  "unknown_in_shown_author",
  "entry_of_no_bytes",
  "entry_of_too_many_bytes",
  ...aboveCounts,
] as const;

export type StrangeInput = (typeof strangeInputs)[number];

const shortTurns = [
  "no_start",
  "past_the_end",
  "skipped",
  "other_copy",
  "interrupted",
  "started_again",
  "other_started",
] as const;

/** Ways to ask for a page that is not the next one. Each must give the fault readInterrupted. */
export const badTurns = [...shortTurns, "after_a_wrong_page", "page_again"] as const;

/** The generator makes short copies, where the other turns prove nothing. */
export const generatedTurns = shortTurns;

const mostPages = 100_000;

export type BadTurn = (typeof badTurns)[number];

export type DropAnswer = "forget" | "unavailable" | "tooLarge";

export type Op =
  | InputOp
  | { readonly tag: "restart"; readonly landed: boolean; readonly chunk: number }
  | { readonly tag: "read"; readonly copy: CopyName; readonly turn: BadTurn }
  | { readonly tag: "interrupt"; readonly copy: CopyName; readonly by: InputOp };

export type InputOp =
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
  | { readonly tag: "log"; readonly first: number; readonly count: number }
  | { readonly tag: "strange"; readonly what: StrangeInput };

/** An input on its way to a core. A strange one has bytes that no message describes. */
export interface Sent {
  readonly bytes: Uint8Array;
  readonly kind: CoreInputKind | null;
  readonly isDamaged: boolean;
  /** The copy whose reading it interrupts. */
  readonly during?: CopyName;
}

/** Told what only the pages of a core show. */
export interface PageWatcher {
  /** A client goes on on another page. */
  readonly wentOn: (client: ClientRecord) => void;
  /** An input came between two pages. `more` says whether the core had more. */
  readonly interrupted: (sent: Sent, more: boolean) => void;
  readonly paged: (page: Page) => void;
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

  readonly #watcher: PageWatcher | undefined;

  constructor(open: () => C, watcher?: PageWatcher) {
    this.#open = open;
    this.#watcher = watcher;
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

      case "log": {
        const after = this.log.length;

        const entries = Array.from({ length: op.count }, (_, at) =>
          sameAgain(op.first + at, after + at === 0),
        );

        return { fresh: false, inputs: [load(after, entries)] };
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
      case "interrupt": {
        const { fresh, inputs } = this.plan(op.by);

        return { fresh, inputs: inputs.map((sent) => ({ ...sent, during: op.copy })) };
      }
    }
  }

  restart(): Seen {
    this.core = this.#open();
    this.log = [];
    this.open = [];
    this.forgotten = [];

    return this.look(quiet);
  }

  send(sent: Sent): Seen {
    const { bytes, kind, during } = sent;
    const reading = during && this.#read(during, 1);
    const { output, entries } = send(this.core, bytes);

    if (reading) {
      this.#expectNoPage(reading.copy, 1);
      this.#watcher?.interrupted(sent, reading.more);
    }

    if (output.fault === null && kind) {
      if (kind.case === "load") {
        this.log = [...this.log, ...kind.value.entries];
      }

      if (kind.case === "stored") {
        if (!same(entries, this.open)) {
          throw new RuleBroken("output.toSend: the bytes that were stored", this.open, entries);
        }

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

  /**
   * Ends with the wrong page and gives the answer to it. The pages before that must be the beginning
   * of the view that a whole reading gives.
   */
  readOutOfTurn(copy: CopyName, turn: BadTurn): OutOfTurn {
    const other = copy === "shown" ? "confirmed" : "shown";
    const readings: Array<Reading> = [];

    if (turn === "no_start") {
      this.#interrupt();
    } else {
      const most = turn === "past_the_end" ? mostPages : turn === "page_again" ? 2 : 1;
      readings.push(this.#read(copy, most));
    }

    if (turn === "after_a_wrong_page") {
      this.#expectNoPage(copy, 2);
    }

    if (turn === "started_again" || turn === "other_started") {
      readings.push(this.#read(turn === "started_again" ? copy : other, 1));
    }

    if (turn === "interrupted") {
      this.#interrupt();
    }

    const [first] = readings;

    const next = {
      no_start: 1,
      past_the_end: first?.pages ?? 1,
      skipped: 2,
      other_copy: 1,
      interrupted: 1,
      started_again: 2,
      other_started: 1,
      after_a_wrong_page: 1,
      page_again: 1,
    }[turn];

    const last = readPage(this.core, turn === "other_copy" ? other : copy, next);
    const fault = last.tag === "fault" ? last.fault : null;
    const seen = this.look(quiet);

    for (const reading of readings) {
      checkBeginning(reading, seen[reading.copy]);
    }

    return { fault, more: first?.more ?? false, seen };
  }

  #read(copy: CopyName, most: number): Reading {
    const reader = new CopyReader(copy);
    let more = true;
    let pages = 0;

    while (more && pages < most) {
      const reply = readPage(this.core, copy, pages);

      if (reply.tag === "fault") {
        throw new RuleBroken(`pages.${copy}: the page that follows`, "a page", reply.fault);
      }

      reader.add(reply.page);
      ({ more } = reply.page);
      pages += 1;
    }

    return { copy, view: reader.view(), more, pages };
  }

  #expectNoPage(copy: CopyName, page: number): void {
    const reply = readPage(this.core, copy, page);
    const got = reply.tag === "fault" ? reply.fault : "a page";

    if (got !== Fault.readInterrupted) {
      const rule = `pages.${copy}: no page after the reading has ended`;
      throw new RuleBroken(rule, Fault.readInterrupted, got);
    }
  }

  #interrupt(): void {
    const { output } = send(this.core, this.#strange("empty").bytes);
    const found = findDifference({ ...quiet, fault: Fault.unreadable }, output);

    if (found) {
      const { path, model, core } = found;
      throw new RuleBroken(`output between two pages: ${path}`, model, core);
    }
  }

  look(output: Output): Seen {
    return {
      output,
      decided: readView(this.core, "decided", this.#watcher),
      confirmed: readView(this.core, "confirmed", this.#watcher),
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
    const unknown = strangeField;

    const bytes = {
      cut_short: () =>
        encodeInput({ case: "dropped", value: { head, reason: DropReason.forget } }).slice(0, -1),
      empty: () => new Uint8Array(),
      kind: () => strangeField,
      drop_reason: () => encodeInput({ case: "dropped", value: { head, reason: 99 } }),
      copy: () => encodeInput({ case: "read", value: { copy: 99, page: 0 } }),
      unknown_in_input: () =>
        Buffer.concat([encodeInput({ case: "decide", value: { proposals: [] } }), unknown]),
      unknown_in_load: () =>
        encodeInput({ case: "load", value: { after: this.log.length, entries: [], unknown } }),
      unknown_in_decide: () => encodeInput({ case: "decide", value: { proposals: [], unknown } }),
      unknown_in_stored: () => encodeInput({ case: "stored", value: { head, unknown } }),
      unknown_in_dropped: () =>
        encodeInput({ case: "dropped", value: { head, reason: DropReason.forget, unknown } }),
      unknown_in_preview: () => encodeInput({ case: "preview", value: { proposals: [], unknown } }),
      unknown_in_read: () =>
        encodeInput({ case: "read", value: { copy: StateCopy.shown, page: 0, unknown } }),
      unknown_in_proposal: () => withProposal("decide", { ...emptyProposal, unknown }),
      unknown_in_author: () =>
        withProposal("decide", { ...emptyProposal, author: { id: "ann", unknown } }),
      unknown_in_shown_proposal: () => withProposal("preview", { ...emptyProposal, unknown }),
      unknown_in_shown_author: () =>
        withProposal("preview", { ...emptyProposal, author: { id: "ann", unknown } }),
      entry_of_no_bytes: () => loadOf(0),
      entry_of_too_many_bytes: () => loadOf(8 * 1024 * 1024 + 1),
      too_many_changes: () => inputAbove("too_many_changes"),
      too_many_fields: () => inputAbove("too_many_fields"),
      too_many_items: () => inputAbove("too_many_items"),
      too_many_items_together: () => inputAbove("too_many_items_together"),
    }[what]();

    return { bytes, kind: null, isDamaged: true };
  }
}

interface Reading {
  readonly copy: CopyName;
  readonly view: Omit<Page, "more">;
  readonly more: boolean;
  readonly pages: number;
}

const checkBeginning = (
  { copy, view, more }: Reading,
  seen: CopyView | ReadonlyArray<CanvasObject>,
): void => {
  const isShown = "length" in seen;

  const whole = itemsOf(
    isShown ? { head: null, objects: seen, deletedIds: [], clients: [] } : seen,
  );

  const items = itemsOf(view);

  if (more && items.length === whole.length) {
    throw new RuleBroken(`pages.${copy}: more only when a part is left`, false, true);
  }

  const found = findDifference(more ? whole.slice(0, items.length) : whole, items);

  if (found) {
    const { path, model, core } = found;
    throw new RuleBroken(`pages.${copy}: the same in each reading: ${path}`, model, core);
  }
};

const one = (kind: CoreInputKind): Work => ({
  fresh: false,
  inputs: [{ bytes: encodeInput(kind), kind, isDamaged: false }],
});

const emptyProposal: Proposal = {
  author: { id: "ann" },
  oldestOpenEdit: 1,
  edit: { clientId: "A", number: 1, digest: new Uint8Array(32), changes: [] },
};

const withProposal = (kind: "decide" | "preview", proposal: Proposal): Uint8Array =>
  encodeInput({ case: kind, value: { proposals: [proposal] } });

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

const sameAgain = (editNumber: number, isFirst: boolean): Uint8Array => {
  const value = valueOf({ case: "whole", value: 1 });
  const field = { name: "x", value };
  const set = { objectId: "o", field, replaced: value, replacedWriter: { id: "ann" } };

  const entry = encodeEntry({
    format: 1,
    author: { id: "ann" },
    clientId: "A",
    editNumber,
    digest: new Uint8Array(32).fill(1),
    changes: [
      isFirst
        ? { kind: { case: "created", value: { objectId: "o", type: "t", fields: [field] } } }
        : { kind: { case: "fieldSet", value: set } },
    ],
  });

  if (entry.ok) {
    return entry.bytes;
  }

  throw new Error(`the schema refuses this entry: ${entry.refusal.reason}`);
};

export const chunks = (log: ReadonlyArray<Uint8Array>, size: number): ReadonlyArray<Sent> => {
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
