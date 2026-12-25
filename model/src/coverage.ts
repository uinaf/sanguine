import type { Watcher } from "./compare.ts";
import { changesIn, damages } from "./damage.ts";
import { applyChanges, entrySize, objectSize } from "./document.ts";
import {
  decodeCoreInput,
  decodeEntry,
  DropReason,
  farthest,
  Fault,
  lastNumber,
  maxCount,
  maxSize,
  RefusalReason,
  valueLimit,
} from "./messages.ts";
import type {
  Author,
  Change,
  CoreInputKind,
  From,
  Place,
  Point,
  Proposal,
  StoredChange,
  Value,
} from "./messages.ts";
import type { Document } from "./document.ts";
import { applyFitting, clientOf, decideEdit } from "./model.ts";
import type { Copy, NewEntry, State } from "./model.ts";
import { badTurns, changesTurns, strangeInputs } from "./run.ts";
import type { Op, Seen, Sent } from "./run.ts";
import type { NamedObject } from "./writers.ts";
import { hasUnknownKind } from "./unknown.ts";
import { byBytes, same, textSize } from "./values.ts";

type Name<T> = Exclude<Extract<keyof T, string>, "unspecified">;

const namesOf = <T extends object>(numbers: T): ReadonlyArray<Name<T>> =>
  Object.keys(numbers).filter((name): name is Name<T> => name !== "unspecified" && name in numbers);

export const reasonNames = namesOf(RefusalReason);
export const faultNames = namesOf(Fault);

const nameIn = <T extends Readonly<Record<string, number>>>(
  numbers: T,
  names: ReadonlyArray<Name<T>>,
  wanted: number,
): Name<T> => {
  const found = names.find((name) => numbers[name] === wanted);

  if (found === undefined) {
    throw new Error(`the model used the number ${wanted}`);
  }

  return found;
};

const interrupting = [
  "decide",
  "preview",
  "load",
  "stored",
  "dropped",
  "unreadable",
  "undecodable",
] as const;

const longCopies = ["confirmed", "decided", "shown", "changes"] as const;

const treeReasons = [
  "moved",
  "parentDeleted",
  "parentMissing",
  "wouldLoop",
  "tooDeep",
  "hasChildren",
] as const;

const seenKinds = ["setPoint", "setOrder", "move", "delete"] as const;

const cases = [
  "answer saved",
  "answer forgotten",
  ...reasonNames.map((reason) => `refused ${reason}` as const),
  ...faultNames.map((fault) => `fault ${fault}` as const),
  "fault batchOpen on load",
  "fault batchOpen on decide",
  "fault batchOpen on preview",
  "fault noBatch on stored",
  "fault noBatch on dropped",
  "fault wrongHead on stored",
  "fault wrongHead on dropped",
  "fault wrongPosition too low",
  "fault wrongPosition too high",
  "fault wrongPosition with no entries",
  "fault wrongPosition before badEntry",
  "fault while a preview is shown",
  ...strangeInputs.map((what) => `unreadable input: ${what}` as const),
  "head of an older group",
  ...badTurns.map((turn) => `page out of turn: ${turn}` as const),
  "input between two pages, and more would follow",
  "page skipped, and more would follow",
  "page of another copy, and more would follow",
  "reading started again, and more would follow",
  "reading of another copy started, and more would follow",
  "wrong page asked first, and more would follow",
  "page asked again, and more would follow",
  ...interrupting.flatMap((input) =>
    longCopies.map((copy) => `${input} between two pages of ${copy}` as const),
  ),
  ...changesTurns.map((turn) => `page of changes out of turn: ${turn}` as const),
  "page that ends with a deleted id",
  "client on two pages",
  "client above floor 1 on two pages",

  "resend below the floor",
  "resend at the floor",
  "resend above the floor",
  "resend of a saved edit",
  "resend of a refused edit",
  "resend with other changes and the same digest",
  "resend in the same group",
  "resend that raises the floor",
  "reused number with a floor that would erase answers",
  "new edit that raises the floor",
  "oldest open number above the edit's number",
  "number with a gap before it",
  "number lower than one already settled",
  "largest number",
  "reused number with a digest that ends the same",
  "same number and digest from two clients",
  "client with more than 256 settled numbers",
  "client with more than 1,000 settled numbers in front of another",
  "more than 1,000 objects",
  "20 clients or more",

  "unknown kind of change",
  "unknown kind of value",
  "unknown field only",

  "group of 0",
  "group of 1",
  "group of 20 or more",
  "group with only refusals and repeats",
  "refusal held back with an entry",
  "stored",
  "dropped forget",
  "dropped unavailable",
  "dropped tooLarge",
  "repeated answer in a dropped group",

  "create",
  "create with no fields",
  "set",
  "set a field that nobody wrote",
  "set a field that was set to nothing",
  "set to nothing",
  "set to the same value",
  "set one field twice in an edit",
  "set a field after the first 64",
  "delete",
  "create in a parent",
  "create in a parent from the same edit",
  "set point",
  "set order",
  "move",
  "move into another parent",
  "move to the top",
  "move with something inside",
  "move without from",
  "from at the top is right",
  "from in a parent is right",
  "from after a change of the parent in the same edit",
  ...seenKinds.map((name) => `refused moved: ${name}` as const),
  "the same place again",
  "the same point again",
  "the same order key again",
  "delete with no ancestor",
  "delete with 1 ancestor",
  "delete with 63 ancestors",
  "object on level 64",
  "level 65 by a create",
  "level 65 by a move",
  "level 65 by what is inside a moved object",
  "loop into itself",
  "loop into a child",
  "loop into something deeper",
  "equal order keys under one parent",
  "order key at the limit",
  "point at the limit",
  "create and delete in one edit",
  "create of an id that an earlier group deleted",
  "create of an id that was loaded as deleted",
  "refused after a good change",
  "refusal of a change wins over the entry size",
  "value flag",
  "value whole",
  "value text",
  "value data",
  "empty text",
  "empty data",
  "text at the limit",
  "data at the limit",
  "ids that JavaScript sorts in another order",

  "object at the limit",
  "object 1 above the limit",
  "entry at the limit",
  "entry 1 above the limit",
  "entry with 1,000 changes or more",
  "entry with 4,076 changes",
  "entry with 4,061 writers",
  "entry by an agent",
  "entry with 3 writers or more",
  "entry that replaces what its author wrote",
  "entry that replaces another run of its author",
  "group at the time of the one before",
  "group at an older time",
  "object with 1,014 fields",
  "delete of an object at the limit",

  "load of 0",
  "load of 2 or more",
  "load of 1,000 or more",
  "load of an entry at the limit",
  "load with a number below the floor",
  "load with a number settled as refused",
  "load with a number settled as saved",
  "load with a bad entry after a good one",
  ...damages.map((kind) => `load damaged: ${kind}` as const),

  "preview",
  "preview after a preview",
  "preview of more than 1,000 edits",
  "preview with an edit that is already saved",
  "preview with an edit that has no effect",
  ...treeReasons.map((reason) => `preview refused ${reason}` as const),
  "load that ends a preview",
  "empty load that ends a preview",
  "decide that ends a preview",

  "known saved",
  "known refused",
  "known number reused",
  "known forgotten",
  "known twice",
  "known beside an edit that is open",

  "load that lists ids",
  "preview that lists ids",
  "stored that lists ids",
  "dropped while ids are listed",
  "decide that lists the ids of a preview",
  "group stays unlisted while it is open",
  "preview from before the first answer ends after it",
  "preview ends after an answer",
  "preview with a refused edit that names another object",
  "fault while ids are listed",
  "as many listed ids as the limit",
  "too many listed ids",
  "too many listed ids by a preview",

  "changes: the first of a core",
  "changes: the first of a core for a host with a number",
  "changes: everything on purpose",
  "changes: after a lost answer",
  "changes: after a number that the core never had",
  "changes: number 1 after the largest",
  "changes: nothing",
  "changes: whole and empty",
  "changes: whole with deleted ids on the canvas",
  "changes: objects and removed ids",
  "changes: a removed id that the host never had",
  "changes: an object that is as before",
  "changes: ids that JavaScript sorts in another order",
  "changes: while a group is open",
  "changes: while a preview is shown",
  "changes: after more than one input",

  "new core",
  "new core with an open group that was stored",
  "new core with an open group that was lost",
  "new core after a drop that was stored",
  "new core after a drop that was lost",
  "new core loaded in parts",
] as const;

export type Case = (typeof cases)[number];

export const notReachable: ReadonlyMap<Case, string> = new Map([
  ["refused canvasFull", "it needs 2^53 - 1 entries"],
  ["refused trapped", "only the host gives it"],
]);

const harmless: ReadonlySet<string> = new Set([
  "none",
  "unknown_field",
  "unknown_inner_field",
  "author_other",
]);

export interface Totals {
  readonly counts: ReadonlyMap<Case, number>;
  readonly inputs: number;
  readonly edits: number;
  readonly changes: number;
}

export class Coverage implements Watcher {
  readonly counts = new Map<Case, number>(cases.map((name) => [name, 0]));
  inputs = 0;
  edits = 0;
  changes = 0;
  #isPreviewed = false;
  #lastHead = 0;
  #lastTime = 0;
  #listing = 0;
  readonly #loadedDeleted = new Set<string>();

  startSequence(): void {
    this.#loadedDeleted.clear();
    this.#isPreviewed = false;
    this.#lastHead = 0;
    this.#lastTime = 0;
    this.#listing = 0;
  }

  totals(): Totals {
    const { counts, inputs, edits, changes } = this;

    return { counts, inputs, edits, changes };
  }

  /** Adds what another thread has seen in its own sequences. */
  add({ counts, inputs, edits, changes }: Totals): void {
    for (const [name, count] of counts) {
      this.counts.set(name, (this.counts.get(name) ?? 0) + count);
    }

    this.inputs += inputs;
    this.edits += edits;
    this.changes += changes;
  }

  missing(): ReadonlyArray<Case> {
    return cases.filter((name) => this.counts.get(name) === 0 && !notReachable.has(name));
  }

  #saw(name: Case, when = true): void {
    if (when) {
      this.counts.set(name, (this.counts.get(name) ?? 0) + 1);
    }
  }

  readonly restarted: Watcher["restarted"] = (op, before) => {
    if (op.tag !== "restart") {
      return;
    }

    const fate = op.landed ? "stored" : "lost";
    this.#saw("new core");
    this.#saw("new core loaded in parts", op.chunk > 0 && before.log.length > op.chunk);

    if (before.open.length > 0) {
      this.#saw(`new core with an open group that was ${fate}`);
    } else if (before.forgotten.length > 0) {
      this.#saw(`new core after a drop that was ${fate}`);
    }

    this.startSequence();
  };

  readonly readOutOfTurn: Watcher["readOutOfTurn"] = (copy, turn, more) => {
    this.#saw("fault readInterrupted");

    if (copy === "changes") {
      const wanted = changesTurns.find((one) => one === turn);

      const isProof = more || wanted === "no_start" || wanted === "past_the_end";

      return wanted && this.#saw(`page of changes out of turn: ${wanted}`, isProof);
    }

    const wanted = badTurns.find((one) => one === turn);

    if (wanted) {
      this.#saw(`page out of turn: ${wanted}`);
    }

    this.#saw("input between two pages, and more would follow", more && turn === "interrupted");
    this.#saw("page skipped, and more would follow", more && turn === "skipped");
    this.#saw("page of another copy, and more would follow", more && turn === "other_copy");
    this.#saw("reading started again, and more would follow", more && turn === "started_again");
    this.#saw(
      "reading of another copy started, and more would follow",
      more && turn === "other_started",
    );
    this.#saw(
      "wrong page asked first, and more would follow",
      more && turn === "after_a_wrong_page",
    );
    this.#saw("page asked again, and more would follow", more && turn === "page_again");
  };

  readonly interrupted: Watcher["interrupted"] = ({ kind, during, bytes }, more) => {
    const strange = decodeCoreInput(bytes).ok ? "unreadable" : "undecodable";
    const input = kind === null ? strange : interrupting.find((name) => name === kind.case);
    const copy = longCopies.find((name) => name === during);

    if (input && copy) {
      this.#saw(`${input} between two pages of ${copy}`, more);
    }
  };

  readonly paged: Watcher["paged"] = ({ deletedIds, clients, more }) => {
    this.#saw(
      "page that ends with a deleted id",
      more && deletedIds.length > 0 && clients.length === 0,
    );
  };

  readonly wentOn: Watcher["wentOn"] = ({ floor }) => {
    this.#saw("client on two pages");
    this.#saw("client above floor 1 on two pages", floor > 1);
  };

  readonly asked: Watcher["asked"] = ({ after }, held, { watched, confirmed, open }, seen) => {
    const { changes } = seen.output;

    if (!changes) {
      return;
    }

    const { number, whole, objects, removedIds } = changes;
    const isFirst = watched.number === null && this.#listing === 0;
    this.#saw("changes: the first of a core", isFirst);
    this.#saw("changes: the first of a core for a host with a number", isFirst && number > 1);
    const isLiving = watched.number !== null;
    this.#saw("changes: everything on purpose", isLiving && after === "zero");
    this.#saw("changes: after a lost answer", isLiving && whole && after === "own" && number > 1);
    const isNever = watched.number !== null && number > watched.number + 1;
    this.#saw("changes: after a number that the core never had", isNever && whole);
    this.#saw("changes: number 1 after the largest", number === 1 && after === "own" && !whole);
    const isEmpty = objects.length + removedIds.length === 0;
    this.#saw("changes: nothing", isEmpty && !whole);
    this.#saw("changes: whole and empty", isEmpty && whole);
    const isDeleted = whole && confirmed.document.deleted.size > 0;
    this.#saw("changes: whole with deleted ids on the canvas", isDeleted);
    this.#saw("changes: objects and removed ids", objects.length > 0 && removedIds.length > 0);

    if (!whole && after === "own") {
      const isNew = (id: string): boolean => !held.has(id);
      this.#saw("changes: a removed id that the host never had", removedIds.some(isNew));
      const isBefore = objects.some((object) => same(object, held.get(object.id)));
      this.#saw("changes: an object that is as before", isBefore);
      this.#saw("changes: after more than one input", this.#listing > 1);
    }

    const isOther = !whole && sortsDifferently(objects);
    this.#saw("changes: ids that JavaScript sorts in another order", isOther);
    this.#saw("changes: while a group is open", open !== null);
    this.#saw("changes: while a preview is shown", this.#isPreviewed);
    this.#listing = 0;
  };

  #sawListing(kind: CoreInputKind, before: State, after: State): void {
    const { number, listed, previewed } = before.watched;
    const isPreview = kind.case === "preview";

    if (isPreview && kind.value.proposals.length > 0) {
      const applied = after.watched.previewed;
      const isUnlisted = objectIdsOf(kind.value.proposals).some((id) => !applied.has(id));
      this.#saw("preview with a refused edit that names another object", isUnlisted);
    }

    if (number === null) {
      return;
    }

    const isMore = after.watched.listed.size > listed.size;
    this.#listing += isMore ? 1 : 0;
    this.#saw("load that lists ids", kind.case === "load" && isMore);
    this.#saw("preview that lists ids", isPreview && isMore);
    this.#saw("stored that lists ids", kind.case === "stored" && isMore);
    this.#saw("dropped while ids are listed", kind.case === "dropped" && listed.size > 0);
    this.#saw("decide that lists the ids of a preview", kind.case === "decide" && isMore);
    this.#saw(
      "group stays unlisted while it is open",
      kind.case === "decide" && after.open !== null,
    );
    const isLate = [...previewed].some((id) => !listed.has(id));
    this.#saw("preview ends after an answer", isLate);
    this.#saw("preview from before the first answer ends after it", isLate && number === 1);
    const { listedIds } = maxCount;
    this.#saw("as many listed ids as the limit", after.watched.listed.size === listedIds);
    this.#saw("too many listed ids", after.watched.number === null);
    this.#saw("too many listed ids by a preview", isPreview && after.watched.number === null);
  }

  #sawKnown({ confirmed }: State, proposals: ReadonlyArray<Proposal>, seen: Seen): void {
    const { known } = seen.output;

    for (const { outcome } of known) {
      this.#saw("known saved", outcome.case === "saved");
      this.#saw("known forgotten", outcome.case === "forgotten");
      const reason = outcome.case === "refused" ? outcome.value.reason : null;
      this.#saw("known number reused", reason === RefusalReason.numberReused);
      this.#saw("known refused", reason !== null && reason !== RefusalReason.numberReused);
    }

    const numbers = known.map(({ clientId, editNumber }) => JSON.stringify([clientId, editNumber]));
    this.#saw("known twice", new Set(numbers).size < numbers.length);

    const isOpen = proposals.some(({ edit: { clientId, number } }) => {
      const { floor, settled } = clientOf(confirmed, clientId);

      return number >= floor && !settled.has(number);
    });

    this.#saw("known beside an edit that is open", known.length > 0 && isOpen);
  }

  readonly stepped: Watcher["stepped"] = (whole, sent, before, seen, after) => {
    const op = whole.tag === "interrupt" ? whole.by : whole;
    const { output } = seen;
    this.inputs += 1;

    if (output.fault !== null) {
      this.#saw(`fault ${nameIn(Fault, faultNames, output.fault)}`);
      this.#saw("fault while a preview is shown", this.#isPreviewed);
      this.#saw("fault while ids are listed", before.watched.listed.size > 0);
      this.#sawFault(op, sent, before.confirmed, output.fault);

      return;
    }

    for (const { outcome } of output.answers) {
      if (outcome.case === "saved" || outcome.case === "forgotten") {
        this.#saw(`answer ${outcome.case}`);
      }

      if (outcome.case === "refused") {
        this.#saw(`refused ${nameIn(RefusalReason, reasonNames, outcome.value.reason)}`);
      }
    }

    if (sent.kind) {
      this.#sawListing(sent.kind, before, after);
    }

    if (sent.kind?.case === "preview") {
      this.#sawKnown(before, sent.kind.value.proposals, seen);
    }

    this.#sawInput(op, sent, before.confirmed, seen);
  };

  #sawFault(op: Op, { kind, isDamaged }: Sent, copy: Copy, fault: Fault): void {
    if (op.tag === "strange") {
      return this.#saw(`unreadable input: ${op.what}`);
    }

    if (!kind) {
      return;
    }

    if (fault === Fault.batchOpen) {
      if (kind.case === "load" || kind.case === "decide" || kind.case === "preview") {
        this.#saw(`fault batchOpen on ${kind.case}`);
      }
    } else if (kind.case === "stored" || kind.case === "dropped") {
      if (fault === Fault.noBatch) {
        return this.#saw(`fault noBatch on ${kind.case}`);
      }

      this.#saw(`fault wrongHead on ${kind.case}`);
      this.#saw("head of an older group", kind.value.head === this.#lastHead);
    } else if (op.tag === "load" && kind.case === "load") {
      if (fault === Fault.wrongPosition) {
        this.#saw("fault wrongPosition too low", op.afterOff < 0);
        this.#saw("fault wrongPosition too high", op.afterOff > 0);
        this.#saw("fault wrongPosition with no entries", kind.value.entries.length === 0);
        const isBad = isDamaged && !harmless.has(op.damage);
        this.#saw("fault wrongPosition before badEntry", isBad);
      } else {
        const { entries } = kind.value;
        const fitting = applyFitting(copy, entries);
        this.#saw("load with a bad entry after a good one", fitting.left.length < entries.length);

        const isNumber = this.#sawBadNumber(fitting.copy, fitting.left[0]);
        const isLast = fitting.left.length === 1;

        if (isDamaged && isLast && (!isNumber || op.damage === "number_twice")) {
          this.#saw(`load damaged: ${op.damage}`);
        }
      }
    }
  }

  #sawBadNumber(copy: Copy, bytes: Uint8Array | undefined): boolean {
    if (!bytes) {
      return false;
    }

    const entry = decodeEntry(bytes);

    if (!entry.ok) {
      return false;
    }

    const { kind } = entry.value;

    if (kind.case !== "edit") {
      return false;
    }

    const { clientId, number } = kind.value;
    const { floor, settled } = clientOf(copy, clientId);
    const outcome = settled.get(number)?.outcome.case;
    const isBad = number < floor || outcome !== undefined;
    const others = new Map([...copy.clients].filter(([id]) => id !== clientId));

    if (isBad && applyFitting({ ...copy, clients: others }, [bytes]).left.length === 0) {
      this.#saw("load with a number below the floor", number < floor);
      this.#saw("load with a number settled as refused", outcome === "refused");
      this.#saw("load with a number settled as saved", outcome === "saved");
    }

    return isBad;
  }

  #sawInput(op: Op, { kind, isDamaged }: Sent, copy: Copy, { output, decided }: Seen): void {
    switch (kind?.case) {
      case "decide": {
        const { proposals, savedAt } = kind.value;

        if (output.toStore) {
          this.#saw("group at the time of the one before", savedAt === this.#lastTime);
          this.#saw("group at an older time", savedAt < this.#lastTime);
          this.#lastTime = savedAt;
        }

        const saved = output.toStore?.entries.length ?? 0;
        const { length } = proposals;
        this.edits += length;
        this.#saw("group of 0", length === 0);
        this.#saw("group of 1", length === 1);
        this.#saw("group of 20 or more", length >= 20);
        this.#saw("group with only refusals and repeats", length > 0 && saved === 0);
        this.#saw("decide that ends a preview", this.#isPreviewed);
        this.#saw("20 clients or more", decided.clients.length >= 20);
        this.#saw("ids that JavaScript sorts in another order", sortsDifferently(decided.objects));
        const isMany = decided.clients.some(({ settled }) => settled.length > 256);
        this.#saw("client with more than 256 settled numbers", isMany);
        const isInFront = decided.clients.slice(0, -1).some(({ settled }) => settled.length > 1000);
        this.#saw("client with more than 1,000 settled numbers in front of another", isInFront);
        this.#saw("more than 1,000 objects", decided.objects.length > 1000);
        this.#sawEdits(copy, proposals, saved > 0);
        break;
      }

      case "stored":
        this.#saw("stored");
        this.#lastHead = kind.value.head;
        break;
      case "dropped": {
        const answer = op.tag === "dropped" ? op.answer : "forget";
        this.#saw(`dropped ${answer}`);

        const isRepeated = output.answers.some(
          ({ outcome }) =>
            outcome.case !== "refused" ||
            outcome.value.reason !== RefusalReason[answer === "forget" ? "unspecified" : answer],
        );

        this.#saw("repeated answer in a dropped group", isRepeated);
        this.#lastHead = kind.value.reason === DropReason.forget ? kind.value.head : 0;
        break;
      }

      case "load": {
        const { length } = kind.value.entries;
        this.#saw("load of 0", length === 0);
        this.#saw("load of 2 or more", length >= 2);
        this.#saw("load of 1,000 or more", length >= 1000);
        this.#saw("load of an entry at the limit", kind.value.entries.some(isFullEntry));
        this.#saw("load that ends a preview", this.#isPreviewed);
        this.#saw("empty load that ends a preview", this.#isPreviewed && length === 0);

        for (const id of decided.deletedIds.filter((one) => !copy.document.deleted.has(one))) {
          this.#loadedDeleted.add(id);
        }

        if (op.tag === "load" && isDamaged) {
          this.#saw(`load damaged: ${op.damage}`);
        } else {
          this.#saw("load damaged: none", length > 0);
        }

        break;
      }

      case "preview":
        this.#saw("preview");
        this.#saw("preview after a preview", this.#isPreviewed);
        this.#saw("preview of more than 1,000 edits", kind.value.proposals.length > 1000);
        this.#sawPreview(copy, kind.value.proposals);
        break;
      default:
    }

    this.#isPreviewed = kind?.case === "preview";
  }

  #sawPreview(start: Copy, proposals: ReadonlyArray<Proposal>): void {
    let copy = start;

    for (const proposal of proposals) {
      const { clientId, number, digest } = proposal.edit;
      const settled = clientOf(start, clientId).settled.get(number);
      const isSaved = settled?.outcome.case === "saved" && same(settled.digest, digest);
      const decided = decideEdit(copy, proposal);
      this.#saw("preview with an edit that is already saved", isSaved);
      this.#saw("preview with an edit that has no effect", !isSaved && !decided.entry);
      const { outcome } = decided.answer;

      for (const reason of treeReasons) {
        const isIt = outcome.case === "refused" && outcome.value.reason === RefusalReason[reason];
        this.#saw(`preview refused ${reason}`, isIt && !settled);
      }

      copy = decided.copy;
    }
  }

  #sawDeletedAgain({ document }: Copy, changes: ReadonlyArray<Change>): void {
    for (const { kind } of changes) {
      if (kind.case === "create" && document.deleted.has(kind.value.objectId)) {
        const isLoaded = this.#loadedDeleted.has(kind.value.objectId);
        this.#saw("create of an id that was loaded as deleted", isLoaded);
        this.#saw("create of an id that an earlier group deleted", !isLoaded);
      }
    }
  }

  #sawEdits(start: Copy, proposals: ReadonlyArray<Proposal>, isHeld: boolean): void {
    let copy = start;
    const inGroup = new Map<string, Proposal>();

    for (const proposal of proposals) {
      const { edit, oldestOpenEdit } = proposal;
      const { clientId, number, digest } = edit;
      const { floor, settled } = clientOf(copy, clientId);
      const first = settled.get(number);
      const numbers = [...settled.keys()];
      const decided = decideEdit(copy, proposal);
      const isRaised = clientOf(decided.copy, clientId).floor > floor;
      const key = JSON.stringify([clientId, number]);
      const twin = inGroup.get(key);
      const { outcome } = decided.answer;
      const isRefused = outcome.case === "refused";

      if (isRefused && outcome.value.reason === RefusalReason.objectDeleted) {
        this.#sawDeletedAgain(start, edit.changes);
      }

      this.changes += edit.changes.length;
      this.#saw("refusal held back with an entry", isHeld && isRefused);
      this.#saw("oldest open number above the edit's number", oldestOpenEdit > number);
      this.#saw("largest number", number === lastNumber);
      this.#saw("resend below the floor", number < floor);

      if (first && same(first.digest, digest)) {
        this.#saw("resend at the floor", number === floor);
        this.#saw("resend above the floor", number > floor);
        this.#saw("resend of a saved edit", first.outcome.case === "saved");
        this.#saw("resend of a refused edit", first.outcome.case === "refused");
        this.#saw("resend that raises the floor", isRaised);
        this.#saw("resend in the same group", twin !== undefined);
        const isOther = twin !== undefined && !same(twin.edit.changes, edit.changes);
        this.#saw("resend with other changes and the same digest", isOther);
      } else if (first) {
        const wouldErase = numbers.some((other) => other < Math.min(oldestOpenEdit, number));
        const isEndSame = same(first.digest.slice(-2), digest.slice(-2));
        this.#saw("reused number with a digest that ends the same", isEndSame);
        this.#saw("reused number with a floor that would erase answers", wouldErase);
      } else if (number >= floor) {
        const isLower = numbers.some((other) => other > number);
        this.#saw("new edit that raises the floor", isRaised);
        this.#saw("number with a gap before it", number > Math.max(0, ...numbers) + 1);
        this.#saw("number lower than one already settled", isLower);
        this.#sawNew(copy, proposal, decided);
      }

      const isShared = [...copy.clients].some(
        ([other, { settled: theirs }]) =>
          other !== clientId && same(theirs.get(number)?.digest, digest),
      );

      this.#saw("same number and digest from two clients", isShared);
      inGroup.set(key, proposal);
      copy = decided.copy;
    }
  }

  #sawNew(copy: Copy, { author, edit }: Proposal, decided: ReturnType<typeof decideEdit>): void {
    const { outcome } = decided.answer;

    if (decided.entry) {
      for (const { kind } of decided.entry.edit.changes) {
        if (kind.case === "fieldSet") {
          const { objectId, field } = kind.value;
          const { fields } = copy.document.objects.get(objectId) ?? {};
          const isBefore = (name: string): boolean => byBytes(name, field.name) < 0;

          const isLate =
            fields?.has(field.name) && [...fields.keys()].filter(isBefore).length >= 64;

          this.#saw("set a field after the first 64", isLate);
        }
      }

      this.#sawTree(copy.document, author, edit.changes);

      return this.#sawEntry(decided.entry);
    }

    if (outcome.case !== "refused") {
      return;
    }

    if (outcome.value.reason === RefusalReason.unknownKind) {
      const hasChange = edit.changes.some(({ kind }) => kind.case === "unknown");
      this.#saw("unknown kind of change", hasChange);
      this.#saw("unknown kind of value", !hasChange && hasUnknownKind(edit));
      this.#saw("unknown field only", !hasUnknownKind(edit));

      return;
    }

    const last = edit.changes.at(-1);

    if (outcome.value.reason === RefusalReason.objectTooLarge && last?.kind.case === "create") {
      const size = objectSize({ ...last.kind.value, id: last.kind.value.objectId });
      this.#saw("object 1 above the limit", size === maxSize.canvasObject + 1);
    }

    const all = applyChanges(copy.document, edit.changes, author);

    if (outcome.value.reason === RefusalReason.editTooLarge && all.tag === "changed") {
      this.#saw("entry 1 above the limit", entrySize(all.stored) === maxSize.entry + 1);
    }

    if (all.tag === "refused") {
      this.#sawRefusedPlace(copy.document, author, edit.changes, all.reason);
    }

    if (all.tag === "refused" && edit.changes.length > 1) {
      const start = applyChanges(copy.document, edit.changes.slice(0, -1), author);

      if (start.tag !== "changed") {
        return;
      }

      this.#saw("refused after a good change");
      const isLarge = entrySize(start.stored) > maxSize.entry;
      this.#saw("refusal of a change wins over the entry size", isLarge);
    }
  }

  #sawRefusedPlace(
    start: Document,
    author: Author,
    changes: ReadonlyArray<Change>,
    reason: RefusalReason,
  ): void {
    let document = start;

    for (const change of changes) {
      const { kind } = change;
      const next = applyChanges(document, [change], author);

      if (next.tag === "changed") {
        document = next.document;
        continue;
      }

      if (reason === RefusalReason.moved) {
        const name = seenKinds.find((one) => one === kind.case);

        return name && this.#saw(`refused moved: ${name}`);
      }

      if (reason === RefusalReason.tooDeep) {
        this.#saw("level 65 by a create", kind.case === "create");
        const isMove = kind.case === "move";
        const parentId = isMove ? kind.value.place.parentId : "";
        const isInside = isMove && levelOf(document, parentId) < 64;
        this.#saw("level 65 by a move", isMove && !isInside);
        this.#saw("level 65 by what is inside a moved object", isInside);
      }

      if (reason === RefusalReason.wouldLoop && kind.case === "move") {
        const { objectId, place } = kind.value;
        const parent = document.objects.get(place.parentId)?.place.parentId;
        this.#saw("loop into itself", place.parentId === objectId);
        this.#saw("loop into a child", parent === objectId);
        this.#saw("loop into something deeper", place.parentId !== objectId && parent !== objectId);
      }

      return;
    }
  }

  #sawTree(start: Document, author: Author, changes: ReadonlyArray<Change>): void {
    let document = start;
    const created = new Set<string>();
    const moved = new Set<string>();

    for (const change of changes) {
      const { kind } = change;
      const next = applyChanges(document, [change], author);

      if (next.tag === "refused" || kind.case === "unknown") {
        return;
      }

      if (kind.case === "setField") {
        ({ document } = next);
        continue;
      }

      const { objectId } = kind.value;
      const before = document.objects.get(objectId);

      if (kind.case === "create" || kind.case === "move") {
        const { place, point } = kind.value;
        const isIn = place.parentId !== "";
        this.#sawPlace(next.document, objectId, place);
        this.#sawPoint(point);
        this.#saw("create in a parent", kind.case === "create" && isIn);
        const isNew = kind.case === "create" && created.has(place.parentId);
        this.#saw("create in a parent from the same edit", isNew);
      }

      if (kind.case === "create") {
        created.add(objectId);
      } else if (before) {
        this.#sawSeen(before.place.parentId, kind.value.from, moved.has(objectId));
      }

      if (kind.case === "move" && before) {
        const { place, point } = kind.value;
        const isOther = place.parentId !== before.place.parentId;
        this.#saw("move");
        this.#saw("move into another parent", isOther && place.parentId !== "");
        this.#saw("move to the top", isOther && place.parentId === "");
        this.#saw("move without from", kind.value.from === undefined);

        const hasChild = [...document.objects.values()].some(
          (one) => one.place.parentId === objectId,
        );

        this.#saw("move with something inside", hasChild);
        this.#saw("the same place again", same(place, before.place) && same(point, before.point));
        moved.add(objectId);
      }

      if (kind.case === "setPoint") {
        this.#saw("set point");
        this.#saw("the same point again", same(kind.value.point, before?.point));
        this.#sawPoint(kind.value.point);
      }

      if (kind.case === "setOrder") {
        this.#saw("set order");
        this.#saw("the same order key again", same(kind.value.order, before?.place.order));
        const place = next.document.objects.get(objectId)?.place;

        if (place) {
          this.#sawPlace(next.document, objectId, place);
        }
      }

      if (kind.case === "delete") {
        const level = levelOf(document, objectId);
        this.#saw("delete with no ancestor", level === 1);
        this.#saw("delete with 1 ancestor", level === 2);
        this.#saw("delete with 63 ancestors", level === 64);
      }

      ({ document } = next);
    }
  }

  #sawSeen(parentId: string, from: From | undefined, isMoved: boolean): void {
    this.#saw("from at the top is right", from !== undefined && parentId === "");
    this.#saw("from in a parent is right", from !== undefined && parentId !== "");
    const isLate = from !== undefined && isMoved;
    this.#saw("from after a change of the parent in the same edit", isLate);
  }

  #sawPlace(document: Document, objectId: string, { parentId, order }: Place): void {
    this.#saw("object on level 64", levelOf(document, objectId) === 64);
    this.#saw("order key at the limit", order.length === maxCount.orderKey);

    const isEqual = [...document.objects].some(
      ([id, { place }]) =>
        id !== objectId && place.parentId === parentId && same(place.order, order),
    );

    this.#saw("equal order keys under one parent", isEqual);
  }

  #sawPoint({ x, y }: Point): void {
    this.#saw("point at the limit", Math.abs(x) === farthest || Math.abs(y) === farthest);
  }

  #sawEntry({ writers, edit: { changes: stored } }: NewEntry): void {
    this.#sawWriters(writers, stored);
    this.#saw("entry at the limit", entrySize(stored) === maxSize.entry);
    this.#saw("entry with 1,000 changes or more", stored.length >= 1000);
    this.#saw("entry with 4,076 changes", stored.length === 4076);
    const written = new Set<string>();
    const created = new Set<string>();

    for (const { kind } of stored) {
      if (kind.case === "created") {
        const { objectId, type, fields } = kind.value;
        created.add(objectId);
        this.#saw("create");
        this.#saw("create with no fields", fields.length === 0);
        this.#saw("object with 1,014 fields", fields.length === 1014);
        const isFull = objectSize({ id: objectId, type, fields }) === maxSize.canvasObject;
        this.#saw("object at the limit", isFull);

        for (const { value } of fields) {
          this.#sawValue(value);
        }
      }

      if (kind.case === "fieldSet") {
        const { objectId, field, replaced, replacedWriter } = kind.value;
        const isNothing = replaced.kind.case === "nothing";
        const key = JSON.stringify([objectId, field.name]);
        this.#saw("set");
        this.#saw("set a field that nobody wrote", replacedWriter === 0);
        this.#saw("set a field that was set to nothing", replacedWriter > 0 && isNothing);
        this.#saw("set to nothing", field.value.kind.case === "nothing");
        this.#saw("set to the same value", same(field.value, replaced));
        this.#saw("set one field twice in an edit", written.has(key));
        this.#sawValue(field.value);
        written.add(key);
      }

      if (kind.case === "deleted") {
        const { object } = kind.value;
        this.#saw("delete");
        this.#saw("create and delete in one edit", created.has(object.id));
        const isFull = objectSize(object) === maxSize.canvasObject;
        this.#saw("delete of an object at the limit", isFull);
      }
    }
  }

  #sawWriters(writers: ReadonlyArray<Author>, stored: ReadonlyArray<StoredChange>): void {
    const [author, ...others] = writers;
    const ids = others.map(({ id }) => id);
    this.#saw("entry with 4,061 writers", writers.length === 4061);
    this.#saw("entry by an agent", author?.agent !== undefined);
    this.#saw("entry with 3 writers or more", writers.length > 2);
    this.#saw("entry that replaces another run of its author", ids.includes(author?.id ?? ""));

    const isOwn = stored.some(
      ({ kind }) => kind.case === "fieldSet" && kind.value.replacedWriter === 1,
    );

    this.#saw("entry that replaces what its author wrote", isOwn);
  }

  #sawValue({ kind }: Value): void {
    if (kind.case === "nothing" || kind.case === "unknown") {
      return;
    }

    this.#saw(`value ${kind.case}`);
    this.#saw("empty text", kind.case === "text" && kind.value === "");
    this.#saw("empty data", kind.case === "data" && kind.value.length === 0);
    this.#saw("text at the limit", kind.case === "text" && textSize(kind.value) === valueLimit);
    this.#saw("data at the limit", kind.case === "data" && kind.value.length === valueLimit);
  }
}

const levelOf = ({ objects }: Document, id: string): number => {
  let level = 0;

  for (let object = objects.get(id); object; object = objects.get(object.place.parentId)) {
    level += 1;
  }

  return level;
};

const isFullEntry = (bytes: Uint8Array): boolean => {
  if (bytes.length < 100_000) {
    return false;
  }

  const entry = decodeEntry(bytes);

  return entry.ok && entrySize(changesIn(entry.value)) === maxSize.entry;
};

const objectIdsOf = (proposals: ReadonlyArray<Proposal>): ReadonlyArray<string> =>
  proposals.flatMap(({ edit }) =>
    edit.changes.flatMap(({ kind }) => (kind.case === "unknown" ? [] : [kind.value.objectId])),
  );

const sortsDifferently = (objects: ReadonlyArray<NamedObject>): boolean => {
  const ids = objects.map(({ id }) => id);

  return !same(ids.toSorted(), ids.toSorted(byBytes));
};
