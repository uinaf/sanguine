import {
  ChangesReader,
  CopyReader,
  encodeInput,
  itemsOf,
  quiet,
  readChanges,
  readChangesPage,
  readPage,
  readShown,
  readView,
  send,
} from "./core.ts";
import type { Changed, Core, CopyName, CopyView, Output, Page } from "./core.ts";
import { damage, strangeField } from "./damage.ts";
import type { Damage } from "./damage.ts";
import { RuleBroken } from "./failure.ts";
import { Host } from "./host.ts";
import type { Question } from "./host.ts";
import {
  decodeEntry,
  DropReason,
  encodeEntry,
  Fault,
  format,
  maxBytes,
  StateCopy,
  usualTime,
} from "./messages.ts";
import type { ClientRecord, CoreInputKind, Entry, Proposal, StoredChange } from "./messages.ts";
import { aboveCounts, badInputs, inputAbove, inputWithFrame, isBadInput } from "./raw.ts";
import { findDifference, same, valueOf } from "./values.ts";
import type { NamedObject } from "./writers.ts";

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
  "unknown_in_changes",
  "unknown_in_proposal",
  "unknown_in_sender",
  "unknown_in_shown_proposal",
  "unknown_in_shown_sender",
  "unknown_in_shown_agent",
  "entry_of_no_bytes",
  "entry_of_too_many_bytes",
  "unknown_in_agent",
  ...badInputs,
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
  "changes_started",
  "changes_skipped",
] as const;

/** Ways to ask for a page that is not the next one. Each must give the fault readInterrupted. */
export const badTurns = [...shortTurns, "after_a_wrong_page", "page_again"] as const;

export const changesTurns = [
  "no_start",
  "past_the_end",
  "skipped",
  "other_copy",
  "other_after",
  "interrupted",
  "started_again",
  "other_started",
  "after_a_wrong_page",
  "page_again",
  "last_page_again",
  "other_number_started",
] as const;

/** The generator makes short copies, where the other turns prove nothing. */
export const generatedTurns = shortTurns;

const mostPages = 100_000;

export type BadTurn = (typeof badTurns)[number] | (typeof changesTurns)[number];

/** What a reading in pages reads. */
export type Target = CopyName | "changes";

/** What a reading of `changes` had given when it was left. */
export interface Begun {
  readonly after: number;
  readonly answer: Changed;
  readonly more: boolean;
}

interface Long {
  readonly isLong?: boolean;
}

export type DropAnswer = "forget" | "tooLarge";

export type Op =
  | InputOp
  | { readonly tag: "restart"; readonly landed: boolean; readonly chunk: number }
  | ({ readonly tag: "changes" } & Question)
  | ({ readonly tag: "read"; readonly copy: Target; readonly turn: BadTurn } & Long)
  | ({ readonly tag: "interrupt"; readonly copy: Target; readonly by: InputOp } & Long);

interface Timed {
  readonly savedAt?: number | undefined;
}

export type InputOp =
  | ({ readonly tag: "decide"; readonly proposals: ReadonlyArray<Proposal> } & Timed)
  | { readonly tag: "preview"; readonly proposals: ReadonlyArray<Proposal> }
  | { readonly tag: "stored"; readonly headOff: number }
  | { readonly tag: "dropped"; readonly headOff: number; readonly answer: DropAnswer }
  | ({
      readonly tag: "load";
      readonly proposals: ReadonlyArray<Proposal>;
      readonly damage: Damage;
      readonly afterOff: number;
    } & Timed)
  | { readonly tag: "log"; readonly first: number; readonly count: number }
  | { readonly tag: "strange"; readonly what: StrangeInput };

/** An input on its way to a core. A strange one has bytes that no message describes. */
export interface Sent extends Long {
  readonly bytes: Uint8Array;
  readonly kind: CoreInputKind | null;
  readonly isDamaged: boolean;
  /** The reading that it interrupts. */
  readonly during?: Target;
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
  readonly shown: ReadonlyArray<NamedObject>;
}

export interface OutOfTurn {
  readonly fault: Fault | null;
  /** True when the page before said that more follows. */
  readonly more: boolean;
  readonly seen: Seen;
}

export const loadsFromElsewhere = (op: Op): boolean =>
  op.tag === "load" || (op.tag === "interrupt" && loadsFromElsewhere(op.by));

export class Run<C extends Core> {
  core: C;
  log: ReadonlyArray<Uint8Array> = [];
  open: ReadonlyArray<Uint8Array> = [];
  forgotten: ReadonlyArray<Uint8Array> = [];
  readonly host = new Host();
  /** The readings of `changes` that the last input or the last reading out of turn left. */
  begun: ReadonlyArray<Begun> = [];

  readonly #watcher: PageWatcher | undefined;

  constructor(core: C, watcher?: PageWatcher) {
    this.#watcher = watcher;
    this.core = core;
  }

  /** `another` is a new core. Only an op that `loadsFromElsewhere` needs it. */
  plan(op: Op, another?: Core): Work {
    switch (op.tag) {
      case "decide":
        return one(groupOf(op));
      case "preview":
        return one({ case: "preview", value: { proposals: op.proposals } });
      case "stored":
        return one({ case: "stored", value: { head: this.#head(op.headOff) } });
      case "dropped": {
        const reason = DropReason[op.answer];

        return one({ case: "dropped", value: { head: this.#head(op.headOff), reason } });
      }

      case "load": {
        const good = this.#elsewhere(op, another);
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
      case "changes":
        return { fresh: false, inputs: [] };
      case "interrupt": {
        const { fresh, inputs } = this.plan(op.by, another);
        const { copy: during, isLong = false } = op;

        return { fresh, inputs: inputs.map((sent) => ({ ...sent, during, isLong })) };
      }
    }
  }

  restart(core: C): Seen {
    this.core = core;
    this.log = [];
    this.open = [];
    this.forgotten = [];

    return this.look(quiet);
  }

  send(sent: Sent): Seen {
    const { bytes, kind, during, isLong = false } = sent;
    this.begun = [];
    const reading = during && this.#read(during, 1, isLong);
    const { output, entries } = send(this.core, bytes);

    if (during && reading) {
      this.#expectNoPage(during, 1);
      this.#leftOff(during, reading, isLong);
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

  /** Asks the question and gives the joined answer to it. */
  ask(question: Question): Seen {
    const after = this.host.start(question);
    const changes = readChanges(this.core, after);
    this.host.end(question, changes);

    return this.look({ ...quiet, changes });
  }

  /**
   * Ends with the wrong page and gives the answer to it. The pages before that must be the beginning
   * of the view that a whole reading gives.
   */
  readOutOfTurn(copy: Target, turn: BadTurn, isLong = false): OutOfTurn {
    const other = copy === "shown" ? "confirmed" : "shown";
    this.begun = [];
    const readings: Array<Reading> = [];
    const after = this.host.after();
    const otherNumber = after === 0 ? 1 : 0;

    const start = (target: Target, most: number, number = after): void => {
      const reading = this.#read(target, most, isLong, number);
      readings.push(reading);
      this.#leftOff(target, reading, isLong);
    };

    if (turn === "no_start") {
      this.#interrupt();
    } else {
      const isWhole = turn === "past_the_end" || turn === "last_page_again";
      const most = isWhole ? mostPages : turn === "page_again" ? 2 : 1;
      const isOther = turn === "other_number_started";
      start(copy, most, isOther ? otherNumber : after);
    }

    if (turn === "after_a_wrong_page") {
      this.#expectNoPage(copy, 2);
    }

    if (turn === "started_again" || turn === "other_started") {
      start(turn === "started_again" ? copy : other, 1);
    }

    if (turn === "changes_started") {
      start("changes", 1);
    }

    if (turn === "interrupted") {
      this.#interrupt();
    }

    const [first] = readings;
    const pages = first?.pages ?? 1;

    const next = {
      no_start: 1,
      past_the_end: pages,
      last_page_again: pages > 1 ? pages - 1 : pages,
      other_number_started: 1,
      skipped: 2,
      other_copy: 1,
      interrupted: 1,
      started_again: 2,
      other_started: 1,
      changes_started: 1,
      changes_skipped: 1,
      other_after: 1,
      after_a_wrong_page: 1,
      page_again: 1,
    }[turn];

    const asked = turn === "changes_skipped" ? "changes" : turn === "other_copy" ? other : copy;
    const last = this.#page(asked, next, turn === "other_after" ? after + 1 : after);

    const isAboutChanges = copy === "changes" || asked === "changes";

    if (isAboutChanges && (asked !== copy || turn === "other_after")) {
      this.#expectNoPage(copy, 1);
    }

    const fault = last.tag === "fault" ? last.fault : null;
    const seen = this.look(quiet);

    for (const reading of readings) {
      if (reading.copy !== "changes") {
        checkBeginning(reading, seen[reading.copy]);
      }
    }

    const more = turn === "last_page_again" ? pages > 1 : (first?.more ?? false);

    return { fault, more, seen };
  }

  #page(target: Target, page: number, after = this.host.after()) {
    return target === "changes"
      ? readChangesPage(this.core, after, page)
      : readPage(this.core, target, page);
  }

  #leftOff(target: Target, { pages }: Reading, isLong: boolean): void {
    if (target === "changes" && !(isLong && pages === 1)) {
      this.host.leftOff();
    }
  }

  #read(target: Target, most: number, isLong: boolean, after = this.host.after()): Reading {
    if (target !== "changes") {
      return this.#readCopy(target, most);
    }

    const reader = new ChangesReader();
    let more = true;
    let pages = 0;

    while (more && pages < most) {
      const reply = readChangesPage(this.core, after, pages);

      if (reply.tag === "fault") {
        throw new RuleBroken("pages.changes: the page that follows", "a page", reply.fault);
      }

      reader.add(reply.page);
      ({ more } = reply.page);
      pages += 1;
    }

    if (isLong && pages === 1 && !more) {
      throw new RuleBroken("pages.changes: more when a part is left", true, false);
    }

    this.begun = [...this.begun, { after, answer: reader.answer(), more }];

    return { copy: target, more, pages };
  }

  #readCopy(copy: CopyName, most: number): Reading {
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

  #expectNoPage(copy: Target, page: number): void {
    const reply = this.#page(copy, page);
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

  #elsewhere(group: Group, other: Core | undefined): ReadonlyArray<Entry> {
    if (!other) {
      throw new Error("a load from elsewhere needs another core");
    }

    send(other, load(0, this.log).bytes);
    const decide = encodeInput(groupOf(group));

    return send(other, decide).output.toStore?.entries ?? [];
  }

  #strange(what: StrangeInput): Sent {
    const head = this.#head(0);
    const unknown = strangeField;

    if (isBadInput(what)) {
      return { bytes: inputWithFrame(what), kind: null, isDamaged: true };
    }

    const bytes = {
      cut_short: () =>
        encodeInput({ case: "dropped", value: { head, reason: DropReason.forget } }).slice(0, -1),
      empty: () => new Uint8Array(),
      kind: () => strangeField,
      drop_reason: () => encodeInput({ case: "dropped", value: { head, reason: 3 } }),
      copy: () => encodeInput({ case: "read", value: { copy: 99, page: 0 } }),
      unknown_in_input: () => Buffer.concat([encodeInput(groupOf({ proposals: [] })), unknown]),
      unknown_in_load: () =>
        encodeInput({ case: "load", value: { after: this.log.length, entries: [], unknown } }),
      unknown_in_decide: () =>
        encodeInput({ case: "decide", value: { proposals: [], savedAt: usualTime, unknown } }),
      unknown_in_stored: () => encodeInput({ case: "stored", value: { head, unknown } }),
      unknown_in_dropped: () =>
        encodeInput({ case: "dropped", value: { head, reason: DropReason.forget, unknown } }),
      unknown_in_preview: () => encodeInput({ case: "preview", value: { proposals: [], unknown } }),
      unknown_in_read: () =>
        encodeInput({ case: "read", value: { copy: StateCopy.shown, page: 0, unknown } }),
      unknown_in_changes: () =>
        encodeInput({ case: "changes", value: { after: this.host.after(), page: 1, unknown } }),
      unknown_in_proposal: () => withProposal("decide", { ...emptyProposal, unknown }),
      unknown_in_sender: () =>
        withProposal("decide", { ...emptyProposal, sender: { id: "ann", unknown } }),
      unknown_in_agent: () => {
        const agent = { personId: "ann", unknown };

        return withProposal("decide", { ...emptyProposal, sender: { id: "bot", agent } });
      },
      unknown_in_shown_proposal: () => withProposal("preview", { ...emptyProposal, unknown }),
      unknown_in_shown_sender: () =>
        withProposal("preview", { ...emptyProposal, sender: { id: "ann", unknown } }),
      unknown_in_shown_agent: () => {
        const agent = { personId: "ann", unknown };

        return withProposal("preview", { ...emptyProposal, sender: { id: "bot", agent } });
      },
      entry_of_no_bytes: () => loadOf(0),
      entry_of_too_many_bytes: () => loadOf(maxBytes.entry + 1),
      too_many_changes: () => inputAbove("too_many_changes"),
      too_many_fields: () => inputAbove("too_many_fields"),
      too_many_items: () => inputAbove("too_many_items"),
      too_many_items_together: () => inputAbove("too_many_items_together"),
    }[what]();

    return { bytes, kind: null, isDamaged: true };
  }
}

interface ReadingOfCopy {
  readonly copy: CopyName;
  readonly view: Omit<Page, "more">;
  readonly more: boolean;
  readonly pages: number;
}

type Reading =
  | ReadingOfCopy
  | (Omit<ReadingOfCopy, "copy" | "view"> & { readonly copy: "changes" });

const checkBeginning = (
  { copy, view, more }: ReadingOfCopy,
  seen: CopyView | ReadonlyArray<NamedObject>,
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

interface Group extends Timed {
  readonly proposals: ReadonlyArray<Proposal>;
}

const groupOf = ({ proposals, savedAt = usualTime }: Group): CoreInputKind => ({
  case: "decide",
  value: { proposals, savedAt },
});

const emptyProposal: Proposal = {
  sender: { id: "ann" },
  oldestOpenEdit: 1,
  seenCountsTo: 0,
  edit: { clientId: "A", number: 1, digest: new Uint8Array(32), changes: [], run: 0, countsIn: "" },
};

const withProposal = (kind: "decide" | "preview", proposal: Proposal): Uint8Array =>
  encodeInput(
    kind === "decide"
      ? groupOf({ proposals: [proposal] })
      : { case: "preview", value: { proposals: [proposal] } },
  );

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
  const set = { objectId: "o", field, replaced: value, replacedWriter: 1 };

  const change: StoredChange = isFirst
    ? { kind: { case: "created", value: { objectId: "o", type: "t", fields: [field] } } }
    : { kind: { case: "fieldSet", value: set } };

  const digest = new Uint8Array(32).fill(1);

  const entry = encodeEntry({
    format,
    writers: [{ id: "ann" }],
    savedAt: usualTime,
    kind: {
      case: "edit",
      value: { clientId: "A", number: editNumber, digest, oldestOpenEdit: 1, changes: [change] },
    },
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
