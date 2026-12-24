import type { Watcher } from "./compare.ts";
import { damages } from "./damage.ts";
import { applyChanges, entrySize, objectSize } from "./document.ts";
import {
  decodeCoreInput,
  decodeEntry,
  DropReason,
  Fault,
  lastNumber,
  maxSize,
  RefusalReason,
  valueLimit,
} from "./messages.ts";
import type { CanvasObject, Change, Proposal, StoredChange, Value } from "./messages.ts";
import { applyFitting, clientOf, decideEdit } from "./model.ts";
import type { Copy } from "./model.ts";
import { badTurns, strangeInputs } from "./run.ts";
import type { Op, Seen, Sent } from "./run.ts";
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

const longCopies = ["confirmed", "decided", "shown"] as const;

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
  "entry with 4,060 changes",
  "entry with 4,075 items",
  "object with 1,015 fields",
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
  "load that ends a preview",
  "empty load that ends a preview",
  "decide that ends a preview",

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

const harmless: ReadonlySet<string> = new Set(["none", "unknown_field", "unknown_inner_field"]);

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
  readonly #loadedDeleted = new Set<string>();

  startSequence(): void {
    this.#loadedDeleted.clear();
    this.#isPreviewed = false;
    this.#lastHead = 0;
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

  readonly readOutOfTurn: Watcher["readOutOfTurn"] = (turn, more) => {
    this.#saw("fault readInterrupted");
    this.#saw(`page out of turn: ${turn}`);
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

  readonly stepped: Watcher["stepped"] = (whole, sent, before, seen) => {
    const op = whole.tag === "interrupt" ? whole.by : whole;
    const { output } = seen;
    this.inputs += 1;

    if (output.fault !== null) {
      this.#saw(`fault ${nameIn(Fault, faultNames, output.fault)}`);
      this.#saw("fault while a preview is shown", this.#isPreviewed);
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

    const { clientId, editNumber } = entry.value;
    const { floor, settled } = clientOf(copy, clientId);
    const outcome = settled.get(editNumber)?.outcome.case;
    const isBad = editNumber < floor || outcome !== undefined;
    const others = new Map([...copy.clients].filter(([id]) => id !== clientId));

    if (isBad && applyFitting({ ...copy, clients: others }, [bytes]).left.length === 0) {
      this.#saw("load with a number below the floor", editNumber < floor);
      this.#saw("load with a number settled as refused", outcome === "refused");
      this.#saw("load with a number settled as saved", outcome === "saved");
    }

    return isBad;
  }

  #sawInput(op: Op, { kind, isDamaged }: Sent, copy: Copy, { output, decided }: Seen): void {
    switch (kind?.case) {
      case "decide": {
        const { proposals } = kind.value;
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
      for (const { kind } of decided.entry.changes) {
        if (kind.case === "fieldSet") {
          const { objectId, field } = kind.value;
          const { fields } = copy.document.objects.get(objectId) ?? {};
          const isBefore = (name: string): boolean => byBytes(name, field.name) < 0;

          const isLate =
            fields?.has(field.name) && [...fields.keys()].filter(isBefore).length >= 64;

          this.#saw("set a field after the first 64", isLate);
        }
      }

      return this.#sawEntry(decided.entry.changes);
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

    const all = applyChanges(copy.document, edit.changes, author.id);

    if (outcome.value.reason === RefusalReason.editTooLarge && all.tag === "changed") {
      this.#saw("entry 1 above the limit", entrySize(all.stored) === maxSize.entry + 1);
    }

    if (all.tag === "refused" && edit.changes.length > 1) {
      const start = applyChanges(copy.document, edit.changes.slice(0, -1), author.id);

      if (start.tag !== "changed") {
        return;
      }

      this.#saw("refused after a good change");
      const isLarge = entrySize(start.stored) > maxSize.entry;
      this.#saw("refusal of a change wins over the entry size", isLarge);
    }
  }

  #sawEntry(stored: ReadonlyArray<StoredChange>): void {
    this.#saw("entry at the limit", entrySize(stored) === maxSize.entry);
    const items = stored.map(({ kind }) => (kind.case === "created" ? kind.value.fields : []));
    this.#saw("entry with 1,000 changes or more", stored.length >= 1000);
    this.#saw("entry with 4,060 changes", stored.length === 4060);
    this.#saw("entry with 4,075 items", stored.length + items.flat().length === 4075);
    const written = new Set<string>();
    const created = new Set<string>();

    for (const { kind } of stored) {
      if (kind.case === "created") {
        const { objectId, type, fields } = kind.value;
        created.add(objectId);
        this.#saw("create");
        this.#saw("create with no fields", fields.length === 0);
        this.#saw("object with 1,015 fields", fields.length === 1015);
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
        this.#saw("set a field that nobody wrote", !replacedWriter);
        this.#saw("set a field that was set to nothing", replacedWriter !== undefined && isNothing);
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

const isFullEntry = (bytes: Uint8Array): boolean => {
  if (bytes.length < 100_000) {
    return false;
  }

  const entry = decodeEntry(bytes);

  return entry.ok && entrySize(entry.value.changes) === maxSize.entry;
};

const sortsDifferently = (objects: ReadonlyArray<CanvasObject>): boolean => {
  const ids = objects.map(({ id }) => id);

  return !same(ids.toSorted(), ids.toSorted(byBytes));
};
