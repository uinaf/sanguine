import { largestName } from "@sanguine.build/core/inside";
import {
  askAllParts,
  askPart,
  ChangesReader,
  comparePart,
  CopyReader,
  encodeInput,
  itemsOf,
  quiet,
  readChanges,
  readAccessEnds,
  readAccessPage,
  readChangesPage,
  readPage,
  readShown,
  readView,
  send,
  takenOf,
} from "./core.ts";
import type { Changed, Core, CopyName, CopyView, Output, Page, PartVerdict } from "./core.ts";
import { damage, strangeField } from "./damage.ts";
import type { Damage } from "./damage.ts";
import { isOnlyAnotherCut, misfit, oneThingOther, recut } from "./damage-parts.ts";
import type { Cut, Misfit } from "./damage-parts.ts";
import { RuleBroken } from "./failure.ts";
import { LookUp } from "./look-up.ts";
import { Host } from "./host.ts";
import type { Question } from "./host.ts";
import {
  decodeEntry,
  DropReason,
  encodeEntry,
  Fault,
  format,
  maxBytes,
  maxCount,
  StateCopy,
  usualTime,
} from "./messages.ts";
import type { ClientRecord, CoreInputKind, Entry, Proposal, StoredChange } from "./messages.ts";
import {
  aboveCounts,
  badChangeNames,
  badInputs,
  inputAbove,
  inputWithChange,
  badEnds,
  badForgets,
  inputWithFrame,
  isBadChange,
  isBadInput,
} from "./raw.ts";
import { findDifference, same, valueOf } from "./values.ts";
import type { NamedObject } from "./writers.ts";
import { atTop } from "./placing.ts";
import { anyPass, isOver, withoutPass } from "./passes.ts";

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
  "unknown_in_rights",
  "unknown_in_end_access",
  "unknown_in_access_ends",
  "unknown_in_forget_clients",
  "forget_clients_at_no_time",
  "end_access_of_nobody",
  "end_access_with_a_short_request",
  "end_access_at_no_time",
  ...badInputs,
  ...badChangeNames,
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
  "part_between",
  "compared_between",
  "stopped_between",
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
  "part_between",
  "compared_between",
  "stopped_between",
] as const;

/** The generator makes short copies, where the other turns prove nothing. */
export const generatedTurns = shortTurns;

const mostPages = 100_000;

const mostEdits = 256;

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

interface BadReading extends Long {
  readonly copy: Target;
  readonly turn: BadTurn;
}

/** Ways to ask for a page of the ends of access that is not the next one. */
export const endsTurns = [
  "no_start",
  "past_the_end",
  "skipped",
  "interrupted",
  "interrupts",
  "changes_between",
] as const;

export type EndsTurn = (typeof endsTurns)[number];

export type DropAnswer = "forget" | "tooLarge";

export type Op =
  | InputOp
  | { readonly tag: "restart"; readonly landed: boolean; readonly chunk: number }
  | ({ readonly tag: "changes" } & Question)
  | ({ readonly tag: "read" } & BadReading)
  | ({ readonly tag: "interrupt"; readonly copy: Target; readonly by: InputOp } & Long)
  | { readonly tag: "part"; readonly turn: PartTurn }
  | {
      /** A new core opens from a snapshot of the log and loads the last entries after it. */
      readonly tag: "open";
      /** It gets a snapshot with this mistake first. */
      readonly misfit: Misfit | "none";
      /** Where the right one is cut, when that is not where the core cuts. */
      readonly cut?: Cut;
      readonly after: number;
      readonly landed: boolean;
    }
  | { readonly tag: "late_part" }
  | { readonly tag: "ends"; readonly turn: EndsTurn }
  | { readonly tag: "check"; readonly by: "replay" | "itself"; readonly wrong: Wrong };

/** `next` begins a snapshot when none goes on, or asks for a part that nobody can give. */
export const partTurns = ["start", "next", "rest", "skipped", "stopped"] as const;

export type PartTurn = (typeof partTurns)[number];

export const checkTurns = [
  "no_start",
  "skipped",
  "interrupted",
  "again",
  "after_the_last",
] as const;

/** What is other in the parts that a core compares, or in their order. Another cut is not wrong. */
export type Wrong =
  | { readonly tag: "nothing" }
  | { readonly tag: "cut"; readonly cut: Cut }
  | { readonly tag: "misfit"; readonly misfit: Misfit }
  | { readonly tag: "other"; readonly at: number }
  | { readonly tag: "behind" }
  | { readonly tag: "turn"; readonly turn: (typeof checkTurns)[number] };

/** The parts for a comparison. Between two of them something else can be read. */
export interface Comparison {
  readonly parts: ReadonlyArray<Uint8Array | "a page">;
  /** What the core has replayed. Without it, the core of the run compares its own copy. */
  readonly log: ReadonlyArray<Uint8Array> | null;
  /** False when it is the right snapshot in the right order. */
  readonly isWrong: boolean;
}

export interface Taken {
  readonly seen: Seen;
  /** True when this step began a snapshot. */
  readonly isNew: boolean;
  readonly parts: ReadonlyArray<Uint8Array>;
  readonly more: boolean;
}

interface Around {
  readonly savedAt?: number | undefined;
  readonly heldIds?: ReadonlyArray<string>;
}

export interface EndsAccess {
  readonly personId: string;
  readonly endsRuns: boolean;
  readonly by?: string;
}

export type InputOp =
  | { readonly tag: "forgetClients"; readonly savedAt: number }
  | ({ readonly tag: "endAccess"; readonly savedAt?: number | undefined } & EndsAccess)
  | ({ readonly tag: "decide"; readonly proposals: ReadonlyArray<Proposal> } & Around)
  | { readonly tag: "preview"; readonly proposals: ReadonlyArray<Proposal> }
  | { readonly tag: "stored"; readonly headOff: number }
  | { readonly tag: "dropped"; readonly headOff: number; readonly answer: DropAnswer }
  | ({
      readonly tag: "load";
      readonly proposals: ReadonlyArray<Proposal>;
      readonly damage: Damage;
      /** Loads this end of access, and no edits. */
      readonly ends?: EndsAccess;
      /** Loads an entry that forgets clients up to this position, and no edits. */
      readonly forgetsUpTo?: number;
      readonly afterOff: number;
    } & Around)
  | { readonly tag: "log"; readonly first: number; readonly count: number }
  | { readonly tag: "strange"; readonly what: StrangeInput };

/** An input on its way to a core. A strange one has bytes that no message describes. */
export interface Sent extends Long {
  readonly bytes: Uint8Array;
  readonly kind: CoreInputKind | null;
  readonly isDamaged: boolean;
  /** The reading that it interrupts. */
  readonly during?: Target;
  /** The entries before the snapshot, when this is its last part. */
  readonly opens?: ReadonlyArray<Uint8Array>;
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

/** The first part of a snapshot that came between two pages. */
export interface Between {
  readonly part: Uint8Array;
  readonly more: boolean;
  /** What the core says about it, when it compared the part of another core. */
  readonly verdict: PartVerdict | null;
}

export interface OutOfTurn {
  readonly fault: Fault | null;
  /** True when the page before said that more follows. */
  readonly more: boolean;
  readonly between: Between | null;
  readonly seen: Seen;
}

/** Whether this step needs a second, new core. */
export const needsAnother = (op: Op): boolean =>
  op.tag === "load" ||
  op.tag === "open" ||
  op.tag === "late_part" ||
  op.tag === "check" ||
  (op.tag === "read" && op.turn === "compared_between") ||
  (op.tag === "interrupt" && needsAnother(op.by));

const replayed = (log: ReadonlyArray<Uint8Array>, another: Core | undefined): Core => {
  if (!another) {
    throw new Error("this step needs another core");
  }

  for (const { bytes } of chunks(log, maxCount.entries)) {
    send(another, bytes);
  }

  return another;
};

export class Run<C extends Core> {
  core: C;
  log: ReadonlyArray<Uint8Array> = [];
  open: ReadonlyArray<Uint8Array> = [];
  forgotten: ReadonlyArray<Uint8Array> = [];
  /** The edits that a group did not take, or for which it had no place. The next one begins with them. */
  putBack: ReadonlyArray<Proposal> = [];
  readonly host = new Host();
  #lookUp = new LookUp();
  /** The readings of `changes` that the last input or the last reading out of turn left. */
  begun: ReadonlyArray<Begun> = [];

  #taken: ReadonlyArray<Proposal> = [];
  #noPlace: ReadonlyArray<Proposal> = [];
  #taking: { readonly parts: ReadonlyArray<Uint8Array>; readonly more: boolean } | null = null;

  readonly #watcher: PageWatcher | undefined;

  constructor(core: C, watcher?: PageWatcher) {
    this.#watcher = watcher;
    this.core = core;
  }

  /** `another` is a new core. Only an op that `needsAnother` uses it. */
  plan(op: Op, another?: Core): Work {
    switch (op.tag) {
      case "decide": {
        const proposals = [...this.#stillOpen(), ...op.proposals].filter(this.#isUnknown);
        this.#noPlace = proposals.slice(mostEdits);

        return one(groupOf({ ...op, proposals: proposals.slice(0, mostEdits) }));
      }

      case "forgetClients":
        return one({ case: "forgetClients", value: { savedAt: op.savedAt } });
      case "endAccess":
        return one(endOfAccess(op));
      case "preview":
        return one({ case: "preview", value: { proposals: op.proposals.map(withoutPass) } });
      case "stored":
        return one({ case: "stored", value: { head: this.#head(op.headOff) } });
      case "dropped": {
        const reason = DropReason[op.answer];

        return one({ case: "dropped", value: { head: this.#head(op.headOff), reason } });
      }

      case "load": {
        const good = this.#elsewhere(op, another);
        const entries = damage(good, op.damage, this.log);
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
      case "open":
        return { fresh: true, inputs: this.#opening(op, another) };
      case "late_part":
        return {
          fresh: false,
          inputs: askAllParts(replayed(this.log, another)).slice(0, 1).map(loadPart),
        };
      case "read":
      case "ends":
      case "changes":
      case "part":
      case "check":
        return { fresh: false, inputs: [] };
      case "interrupt": {
        const { fresh, inputs } = this.plan(op.by, another);
        const { copy: during, isLong = false } = op;

        return { fresh, inputs: inputs.map((sent) => ({ ...sent, during, isLong })) };
      }
    }
  }

  /** The host looks into the log first, and the core never hears of what it finds there (E3). */
  readonly #isUnknown = ({ edit }: Proposal): boolean => {
    this.#lookUp.read(this.log);

    return !this.#lookUp.has(edit);
  };

  #stillOpen(): ReadonlyArray<Proposal> {
    if (this.putBack.length === 0) {
      return [];
    }

    const accessEnds = new Map(
      readAccessEnds(this.core).map(({ personId, position }) => [personId, position]),
    );

    return this.putBack.filter((proposal) => !isOver({ accessEnds }, proposal));
  }

  restart(core: C): Seen {
    this.core = core;
    this.log = [];
    this.#lookUp = new LookUp();
    this.open = [];
    this.forgotten = [];
    this.putBack = [];
    this.#taken = [];
    this.#noPlace = [];
    this.#taking = null;

    return this.look(quiet);
  }

  /** Reads parts of a snapshot of this core. It asks for the next one as long as there is one. */
  take(turn: PartTurn): Taken {
    const before = this.#taking;
    const isGoing = before?.more === true;

    if (turn === "stopped") {
      this.#stopSnapshot();
      this.#expectNoPart(before?.parts.length ?? 1);
    } else if (turn === "skipped" || (turn === "next" && !isGoing)) {
      const next = before?.parts.length ?? 1;
      this.#expectNoPart(turn === "skipped" && isGoing ? next + 1 : next);
      this.#expectNoPart(next);
    } else {
      const isNew = turn === "start" || !isGoing;
      const parts = isNew ? [] : [...before.parts];
      const more = this.#takeOne(parts, turn === "rest");
      this.#taking = { parts, more };

      return { seen: this.look(quiet), isNew, parts, more };
    }

    this.#taking = null;

    return { seen: this.look(quiet), isNew: true, parts: [], more: true };
  }

  #takeOne(parts: Array<Uint8Array>, isRest: boolean): boolean {
    for (;;) {
      const reply = askPart(this.core, parts.length);

      if (reply.tag === "fault") {
        throw new RuleBroken("snapshot: the part that follows", "a part", reply.fault);
      }

      parts.push(reply.part);

      if (!reply.more || !isRest) {
        return reply.more;
      }
    }
  }

  #expectNoPart(number: number): void {
    const reply = askPart(this.core, number);
    const got = reply.tag === "fault" ? reply.fault : "a part";

    if (got !== Fault.readInterrupted) {
      const rule = "snapshot: no part that is not the next one";
      throw new RuleBroken(rule, Fault.readInterrupted, got);
    }
  }

  #stopSnapshot(): void {
    this.#taking = null;
    const { output } = send(this.core, encodeInput({ case: "stopSnapshot", value: {} }));
    this.#expectQuiet(output);
  }

  #expectQuiet(output: Output): void {
    const found = findDifference(quiet, output);

    if (found) {
      throw new RuleBroken(`output: nothing to say: ${found.path}`, found.model, found.core);
    }
  }

  #opening(
    { misfit: wrong, cut, after, landed }: Extract<Op, { readonly tag: "open" }>,
    another: Core | undefined,
  ) {
    const last = this.open.length > 0 ? this.open : this.forgotten;
    const log = landed ? [...this.log, ...last] : this.log;
    const position = Math.max(0, log.length - after);
    const before = log.slice(0, position);
    const parts = askAllParts(replayed(before, another));
    const bad = wrong === "none" ? null : misfit(parts, wrong);
    const good = (cut ? recut(parts, cut) : parts).map(loadPart);

    return [
      ...(bad ? [...bad.map(loadPart), ...whileOpening()] : []),
      ...good.slice(0, -1),
      ...good.slice(-1).map((sent): Sent => ({ ...sent, opens: before })),
      ...chunks(log.slice(position), maxCount.entries, position),
    ];
  }

  /** The parts that a core gets to compare. `another` is a new core and gives them. */
  comparison({ by, wrong }: Extract<Op, { readonly tag: "check" }>, another: Core): Comparison {
    const { log } = this;
    const good = askAllParts(replayed(log, another));
    const own = by === "itself" ? null : log;
    const right = { parts: good, log: own, isWrong: false };

    switch (wrong.tag) {
      case "nothing":
        return right;
      case "cut":
        return { ...right, parts: recut(good, wrong.cut) };
      case "behind":
        return log.length === 0 ? right : { ...right, log: log.slice(0, -1), isWrong: true };
      case "misfit": {
        const parts = misfit(good, wrong.misfit);

        return parts ? { ...right, parts, isWrong: true } : right;
      }

      case "other": {
        const others = oneThingOther(good);
        const parts = others[wrong.at % Math.max(1, others.length)]?.();

        return parts ? { ...right, parts, isWrong: !isOnlyAnotherCut(good, parts) } : right;
      }

      case "turn": {
        const [first, second, ...rest] = good;

        if (!first || !second) {
          return right;
        }

        const parts = {
          no_start: [second],
          skipped: [first, ...(rest.length > 0 ? rest : [first, second, second])],
          interrupted: [first, "a page" as const, second],
          again: [first, second, first, second, ...rest],
          after_the_last: [...good, good.at(-1) ?? first],
        }[wrong.turn];

        return { ...right, parts, isWrong: wrong.turn !== "again" };
      }
    }
  }

  /** Without a log, `another` is not needed. */
  compare({ parts, log }: Comparison, another?: Core): Seen {
    const core = log ? replayed(log, another) : this.core;

    const compared = parts.flatMap((part) => {
      if (part !== "a page") {
        return [comparePart(core, part)];
      }

      readPage(core, "shown", 0);

      return [];
    });

    return this.look({ ...quiet, compared });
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

      if (sent.opens) {
        this.#lookUp = new LookUp();
        this.log = sent.opens;
      }

      if (kind.case === "decide") {
        const { proposals } = kind.value;
        this.#taken = takenOf(proposals, output);
        this.putBack = [...proposals.slice(this.#taken.length), ...this.#noPlace];
      }

      if (kind.case === "endAccess" || kind.case === "forgetClients") {
        this.#taken = [];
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

        if (isForgotten && this.putBack.length > 0) {
          this.putBack = [...this.#taken, ...this.putBack];
        }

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
  readOutOfTurn({ copy, turn, isLong = false }: BadReading, another?: Core): OutOfTurn {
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

    let between: Between | null = null;

    if (turn === "part_between") {
      const parts: Array<Uint8Array> = [];
      const hasMore = this.#takeOne(parts, false);
      between = parts[0] ? { part: parts[0], more: hasMore, verdict: null } : null;
    }

    if (turn === "compared_between") {
      const [part = new Uint8Array(), ...rest] = askAllParts(replayed(this.log, another));
      between = { part, more: rest.length > 0, verdict: comparePart(this.core, part) };
    }

    if (turn === "stopped_between") {
      this.#stopSnapshot();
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
      part_between: 1,
      compared_between: 1,
      stopped_between: 1,
      other_after: 1,
      after_a_wrong_page: 1,
      page_again: 1,
    }[turn];

    const asked = turn === "changes_skipped" ? "changes" : turn === "other_copy" ? other : copy;
    const last = this.#page(asked, next, turn === "other_after" ? after + 1 : after);

    if (turn === "part_between") {
      this.#stopSnapshot();
    }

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

    return { fault, more, between, seen };
  }

  readEndsOutOfTurn(turn: EndsTurn): Seen {
    const pages = turn === "no_start" || turn === "interrupts" ? 0 : this.#endsUpTo(turn);

    if (turn === "no_start") {
      this.#interrupt();
    }

    if (turn === "interrupted") {
      readPage(this.core, "shown", 0);
    }

    if (turn === "changes_between") {
      readChangesPage(this.core, 0, 0);
      this.host.leftOff();
    }

    if (turn === "interrupts") {
      readPage(this.core, "shown", 0);
      readAccessPage(this.core, 0);
      this.#expectNoPage("shown", 1);

      return this.look(quiet);
    }

    this.#expectNoEnds(turn === "past_the_end" ? pages : turn === "skipped" ? 2 : 1);
    this.#expectNoEnds(1);

    return this.look(quiet);
  }

  #endsUpTo(turn: EndsTurn): number {
    for (let page = 0; ; page += 1) {
      const reply = readAccessPage(this.core, page);

      if (reply.tag === "fault") {
        throw new RuleBroken("pages.accessEnds: the page that follows", "a page", reply.fault);
      }

      if (!reply.page.more || turn !== "past_the_end") {
        return page + 1;
      }
    }
  }

  #expectNoEnds(page: number): void {
    const reply = readAccessPage(this.core, page);
    const got = reply.tag === "fault" ? reply.fault : "a page";

    if (got !== Fault.readInterrupted) {
      const rule = "pages.accessEnds: no page after the reading has ended";
      throw new RuleBroken(rule, Fault.readInterrupted, got);
    }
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

  #elsewhere(
    {
      ends,
      forgetsUpTo: upTo,
      ...group
    }: Group & { readonly ends?: EndsAccess; readonly forgetsUpTo?: number },
    other: Core | undefined,
  ): ReadonlyArray<Entry> {
    if (upTo !== undefined) {
      const kind = { case: "clientsForgotten", value: { upTo } } as const;

      return [{ format, writers: [], savedAt: group.savedAt ?? usualTime, kind }];
    }

    if (!other) {
      throw new Error("a load from elsewhere needs another core");
    }

    send(other, load(0, this.log).bytes);
    const input = encodeInput(
      ends
        ? endOfAccess({ ...group, ...ends })
        : groupOf({ ...group, proposals: group.proposals.filter(this.#isUnknown) }),
    );

    return send(other, input).output.toStore?.entries ?? [];
  }

  #strange(what: StrangeInput): Sent {
    const head = this.#head(0);
    const unknown = strangeField;

    if (isBadInput(what)) {
      return { bytes: inputWithFrame(what), kind: null, isDamaged: true };
    }

    if (isBadChange(what)) {
      return { bytes: inputWithChange(what), kind: null, isDamaged: true };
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
        encodeInput({
          case: "decide",
          value: { proposals: [], savedAt: usualTime, heldIds: [], unknown },
        }),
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
      unknown_in_rights: () =>
        withProposal("decide", { ...emptyProposal, can: { ...anyPass.can, unknown } }),
      unknown_in_end_access: () => endWith({ unknown }),
      unknown_in_access_ends: () =>
        encodeInput({ case: "accessEnds", value: { page: 0, unknown } }),
      unknown_in_forget_clients: () =>
        encodeInput({ case: "forgetClients", value: { savedAt: usualTime, unknown } }),
      forget_clients_at_no_time: () => badForgets.noTime,
      end_access_of_nobody: () => badEnds.nobody,
      end_access_with_a_short_request: () => badEnds.shortRequest,
      end_access_at_no_time: () => badEnds.noTime,
      entry_of_no_bytes: () => loadOf(0),
      entry_of_too_many_bytes: () => loadOf(maxBytes.entry + 1),
      too_many_changes: () => inputAbove("too_many_changes"),
      too_many_fields: () => inputAbove("too_many_fields"),
      too_many_items: () => inputAbove("too_many_items"),
      too_many_items_together: () => inputAbove("too_many_items_together"),
      too_many_held_ids: () => inputAbove("too_many_held_ids"),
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

interface Group extends Around {
  readonly proposals: ReadonlyArray<Proposal>;
}

const groupOf = ({ proposals, savedAt = usualTime, heldIds = [] }: Group): CoreInputKind => ({
  case: "decide",
  value: { proposals, savedAt, heldIds },
});

const endOfAccess = ({
  personId,
  endsRuns,
  by = "",
  savedAt = usualTime,
}: EndsAccess & Pick<Around, "savedAt">): CoreInputKind => ({
  case: "endAccess",
  value: { personId, endsRuns, by, savedAt, requestId: Buffer.from("sixteen bytes 16") },
});

const endWith = (more: { readonly unknown: Uint8Array }): Uint8Array => {
  const kind = endOfAccess({ personId: "ann", endsRuns: false });

  if (kind.case !== "endAccess") {
    throw new Error("an end of access is one");
  }

  return encodeInput({ ...kind, value: { ...kind.value, ...more } });
};

const emptyProposal: Proposal = {
  ...anyPass,
  sender: { id: "ann" },
  oldestOpenEdit: 1,
  edit: {
    clientId: "A",
    number: 1,
    digest: new Uint8Array(32),
    changes: [],
    run: 0,
    countsIn: "",
    ...largestName,
  },
};

const withProposal = (kind: "decide" | "preview", proposal: Proposal): Uint8Array =>
  encodeInput(
    kind === "decide"
      ? groupOf({ proposals: [proposal] })
      : { case: "preview", value: { proposals: [withoutPass(proposal)] } },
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

const loadPart = (part: Uint8Array): Sent => {
  const kind = { case: "loadPart", value: { part } } as const;

  return { bytes: encodeInput(kind), kind, isDamaged: false };
};

const whileOpening = (): ReadonlyArray<Sent> => [
  ...[new Uint8Array(), strangeField].map((bytes) => ({ bytes, kind: null, isDamaged: true })),
  ...[
    groupOf({ proposals: [] }),
    { case: "preview", value: { proposals: [] } } as const,
    { case: "load", value: { after: 0, entries: [] } } as const,
    { case: "stored", value: { head: 1 } } as const,
    { case: "dropped", value: { head: 1, reason: DropReason.forget } } as const,
    { case: "changes", value: { after: 0, page: 0 } } as const,
    { case: "snapshot", value: { part: 0 } } as const,
    { case: "stopSnapshot", value: {} } as const,
    { case: "comparePart", value: { part: Uint8Array.of(1) } } as const,
  ].flatMap((kind) => one(kind).inputs),
];

const sameAgain = (editNumber: number, isFirst: boolean): Uint8Array => {
  const value = valueOf({ case: "whole", value: 1 });
  const field = { name: "x", value };
  const set = { objectId: "o", field, replaced: value, replacedWriter: 1 };

  const change: StoredChange = isFirst
    ? { kind: { case: "created", value: { objectId: "o", type: "t", ...atTop, fields: [field] } } }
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

export const chunks = (
  log: ReadonlyArray<Uint8Array>,
  size: number,
  start = 0,
): ReadonlyArray<Sent> => {
  if (size === 0) {
    return [load(0, log)];
  }

  const loads: Array<Sent> = [];

  for (let at = 0; at < log.length; at += size) {
    loads.push(load(start + at, log.slice(at, at + size)));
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
