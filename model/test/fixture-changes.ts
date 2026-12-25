import { decodeEntry, lastNumber, maxCount } from "../src/messages.ts";
import type { Answer, Change, Changes, Proposal } from "../src/messages.ts";
import { PageWriter } from "./fixture-frame.ts";
import type { OwnObject } from "./fixture-frame.ts";

/** Each one breaks one sentence of SPEC.md about `changes` or `known`. The text says what the core then does. */
export const wrongChanges = {
  loaded_left_out: "does not list what a load changes",
  stored_left_out: "does not list a stored group",
  old_preview_left_out: "does not list the preview before a new one",
  new_preview_left_out: "does not list what a preview changes",
  decide_forgets_preview: "does not list the preview that a decide ends",
  empty_load_forgets_preview: "does not list the preview that an empty load ends",
  preview_before_first_ask: "forgets a preview from before its first answer",
  preview_ids_gone_with_answer: "forgets the open preview with a complete answer",
  preview_end_compares: "lists only what the end of a preview really changes",
  only_latest_input: "lists only what the latest input changes",
  refused_edit_listed: "lists the objects of a refused guess",
  half_edit_listed: "lists the good first change of a refused guess",
  repeated_guess_listed: "lists the objects of a guess that is there again",
  saved_edit_listed: "lists the objects of an open edit that is saved by now",
  refused_guess_blocks_later: "lists nothing after a refused guess",
  dropped_group_listed: "lists a group that was dropped",
  decided_too_early: "lists a group before it is stored",
  read_lists_objects: "lists what a read gives",
  first_page_lists: "lists again what a first page gives",
  bad_load_listed: "lists the good entries of a bad load",
  fault_clears: "lists nothing any more after a fault",
  removed_left_out: "never gives a removed id",
  never_there_left_out: "leaves out a removed id that the answer before did not have",
  unchanged_left_out: "leaves out an object that is as before",
  gone_stays_removed: "gives an id as removed although it is there again",
  confirmed_objects: "gives the objects of the confirmed copy",
  whole_lists_deleted: "gives every deleted id with a whole answer",
  changes_in_javascript_order: "sorts the listed ids the way JavaScript does",
  always_whole: "gives everything each time",
  never_whole: "gives only what is listed, for any number",
  larger_number_accepted: "takes a larger number for its own",
  number_0_at_start: "has the number 0 when it is new",
  number_counts_from_one: "counts its own answers",
  number_above_both: "gives a number above every one that it gave before",
  largest_number_passed: "goes on above the largest number",
  number_moves_on_first_page: "takes the new number with the first page",
  ids_gone_on_first_page: "forgets the listed ids with the first page",
  ids_never_gone: "keeps the listed ids after an answer",
  ids_stay_after_whole: "keeps the listed ids after a whole answer",
  no_cap: "lists any number of ids",
  cap_1_early: "forgets the ids at the limit",
  cap_1_late: "forgets the ids 2 above the limit",
  cap_counts_repeats: "counts an id again for each input",
  cap_for_each_input: "counts the ids of each input alone",
  cap_counts_bad_load: "counts the ids of a bad load",
  cap_counts_refused_edit: "counts the ids of a refused guess",
  cap_forgets_preview: "forgets the open preview at the limit",
  too_many_forgotten_by_first_page: "takes the old number back with a first page",
  too_many_forgotten_by_fault: "takes the old number back after a fault",
  too_many_forever: "gives everything for good after too many ids",
  changes_ends_preview: "ends the preview when it is asked what changed",
  fault_while_group_open: "gives no answer while a group is open",
  decide_keeps_changes: "gives the next page after decide",
  preview_keeps_changes: "gives the next page after preview",
  load_keeps_changes: "gives the next page after load",
  stored_keeps_changes: "gives the next page after stored",
  dropped_keeps_changes: "gives the next page after dropped",
  undecodable_keeps_changes: "gives the next page after bytes that end too early",
  read_keeps_changes: "gives the next page of the changes after a read",
  strange_changes_keeps_changes: "gives the next page after a question with an unknown field",
  changes_keeps_read: "gives the next page of a copy after a page of the changes",
  bad_changes_keeps_read: "gives the next page of a copy after a wrong page of the changes",
  read_start_refused: "refuses page 0 of a copy while another reading goes on",
  changes_start_refused: "refuses page 0 of the changes while another one goes on",
  other_after_accepted: "gives the next page for another number",
  page_before_unknown: "looks at the page before it looks for unknown fields",
  last_page_again: "gives the last page again when it is asked again",
  empty_last_page: "ends every answer with an empty page",
  first_page_twice: "gives the first page again as the second one",
  more_on_last_page: "says more on the last page",
  whole_only_on_first_page: "says whole only on the first page",
  removed_lost_at_cut: "loses a removed id at the end of a page",
  known_missing: "never says what is known",
  known_without_reused: "does not say that a number is reused",
  known_ignores_digest: "gives the first answer also to another digest in a preview",
  known_from_guess: "takes an answer of the guess for a known one",
  known_copies_the_last: "gives the second copy of a number the answer of the first one",
  known_backwards: "gives the known answers backwards",
  known_once: "gives a number that occurs twice one known answer",
  known_refusal_as_nothing: "does not say that a number is refused",
  known_forgotten_as_nothing: "does not say that a number is forgotten",
  known_position_is_head: "gives the head as the position of a saved edit",
  known_raises_floor: "raises the floor for a known edit",
  guess_raises_no_floor: "raises no floor in the shown copy",
} as const;

export type WrongChange = keyof typeof wrongChanges;

export const isWrongChange = (name: string): name is WrongChange =>
  Object.hasOwn(wrongChanges, name);

type Objects = ReadonlyMap<string, OwnObject>;

interface World {
  readonly shown: Objects;
  readonly confirmed: Objects;
  readonly deleted: ReadonlySet<string>;
}

type Item = OwnObject | string;

interface Reading {
  readonly after: number;
  readonly number: number;
  readonly whole: boolean;
  readonly pages: ReadonlyArray<ReadonlyArray<Item>>;
  readonly writer: PageWriter;
  next: number;
}

const isId = (item: Item): item is string => Object(item) !== item;
const isObject = (item: Item): item is OwnObject => !isId(item);

export const idsOf = (changes: ReadonlyArray<Change>): ReadonlyArray<string> =>
  changes.flatMap(({ kind }) => (kind.case === "unknown" ? [] : [kind.value.objectId]));

export const idsOfEntries = (
  entries: ReadonlyArray<Uint8Array>,
  wrong?: string,
): ReadonlyArray<string> => {
  const ids: Array<string> = [];

  for (const bytes of entries) {
    const entry = decodeEntry(bytes);

    const changes =
      entry.ok && entry.value.kind.case === "edit" ? entry.value.kind.value.changes : [];

    const lines =
      entry.ok && entry.value.kind.case === "undo" ? entry.value.kind.value.objects : [];

    for (const { objectId, back, keptParts } of lines) {
      const isListed = back.length > 0 && wrong !== "back_object_not_listed";

      if (isListed || (keptParts.length > 0 && wrong === "kept_object_listed")) {
        ids.push(objectId);
      }
    }

    for (const { kind } of changes) {
      if (kind.case === "deleted") {
        ids.push(kind.value.object.id);
      } else if (kind.case !== "unknown") {
        ids.push(kind.value.objectId);
      }
    }
  }

  return ids;
};

const contentOf = ({ type, fields }: OwnObject): string =>
  JSON.stringify([type, fields.map(({ name, value }) => [name, value])]);

const cut = (items: ReadonlyArray<Item>): ReadonlyArray<ReadonlyArray<Item>> => {
  const pages: Array<ReadonlyArray<Item>> = [];
  let start = 0;

  while (start < items.length || pages.length === 0) {
    const first = items[start];
    const isMany = first !== undefined && isId(first) && items.length > 3000;
    const end = start + (isMany ? 1000 : 3);
    pages.push(items.slice(start, end));
    start = end;
  }

  return pages;
};

const inBytes = (a: string, b: string): number => Buffer.compare(Buffer.from(a), Buffer.from(b));
const inUnits = (a: string, b: string): number => (a < b ? -1 : 1);

/** What the fixture remembers for `changes`. 0 says that it has no number. */
export class FixtureChanges {
  readonly #wrong: string | undefined;
  readonly #listed = new Set<string>();
  readonly #gone = new Set<string>();
  #number = 0;
  #isNew = true;
  #guess: ReadonlyArray<string> = [];
  #reading: Reading | null = null;
  #last: Objects = new Map();
  #given = 0;
  #repeats = 0;
  #numberBefore = 0;
  #hadTooMany = false;

  constructor(wrong: string | undefined) {
    this.#wrong = wrong;
    this.#isNew = wrong !== "number_0_at_start";
  }

  /** An input without a fault that is no reading. `own` are its ids, `began` those of a new preview. */
  took(
    input: string,
    { own, began, entries }: Record<"own" | "began", ReadonlyArray<string>> & { entries: number },
    { shown, confirmed }: World,
    was: Objects,
  ): void {
    const isEmptyLoad = input === "load" && entries === 0;

    const isForgotten =
      (this.#wrong === "old_preview_left_out" && input === "preview") ||
      (this.#wrong === "decide_forgets_preview" && input === "decide") ||
      (this.#wrong === "empty_load_forgets_preview" && isEmptyLoad);

    const isOther = (id: string): boolean =>
      JSON.stringify(was.get(id)) !== JSON.stringify(confirmed.get(id));

    const ended =
      this.#wrong === "preview_end_compares" ? this.#guess.filter(isOther) : this.#guess;

    const isLeftOut = this.#wrong === `${input}ed_left_out` || this.#wrong === `${input}_left_out`;
    const isNew = this.#isNew;

    this.#list([
      ...(isForgotten ? [] : ended),
      ...(isLeftOut ? [] : own),
      ...(this.#wrong === "new_preview_left_out" ? [] : began),
    ]);

    const isLost =
      (isNew && this.#wrong === "preview_before_first_ask") ||
      (!isNew && this.#isNew && this.#wrong === "cap_forgets_preview");

    this.#guess = isLost ? [] : began;

    for (const id of this.#wrong === "gone_stays_removed" ? this.#listed : []) {
      if (!shown.has(id)) {
        this.#gone.add(id);
      }
    }
  }

  failed(loaded: ReadonlyArray<string> | null): void {
    if (this.#wrong === "fault_clears") {
      this.#listed.clear();
    }

    if (loaded && this.#wrong === "bad_load_listed") {
      this.#list(loaded);
    }

    if (loaded && this.#wrong === "cap_counts_bad_load") {
      this.count(loaded);
    }

    if (this.#hadTooMany && this.#wrong === "too_many_forgotten_by_fault") {
      this.#takeBack();
    }
  }

  /** Forgets everything if these ids would be too many, and lists none of them. */
  count(ids: ReadonlyArray<string>): void {
    if (!this.#isNew && new Set([...this.#listed, ...ids]).size > maxCount.listedIds) {
      this.#forget();
    }
  }

  readAll(objects: Objects): void {
    if (this.#wrong === "read_lists_objects") {
      this.#list([...objects.keys()]);
    }
  }

  endReading(): void {
    this.#reading = null;
  }

  isReading(): boolean {
    return this.#reading !== null;
  }

  follows(after: number, page: number): boolean {
    return page === 0 || (this.#reading?.after === after && this.#reading.next === page);
  }

  /** Null when the page does not follow. */
  page(after: number, page: number, world: World): Changes | null {
    const isRefused = this.#wrong === "changes_start_refused" && this.#reading !== null;

    if (page === 0 && !isRefused) {
      this.#reading = this.#start(after, world);
    }

    const reading = this.#reading;
    const isOther = reading?.after !== after && this.#wrong !== "other_after_accepted";

    if (!reading || isRefused || isOther || reading.next !== page) {
      this.#reading = null;

      return null;
    }

    const { pages, number, whole, writer } = reading;
    const at = this.#wrong === "first_page_twice" && page > 0 ? page - 1 : page;
    const found = pages[at] ?? [];
    const isLater = this.#wrong === "empty_last_page" && found.length > 0;
    const more = isLater || pages.length > at + 1;
    const removedIds = found.filter(isId);

    if (more && this.#wrong === "removed_lost_at_cut") {
      removedIds.pop();
    }

    this.#turn(reading, more, world);

    if (page === 0 && more && this.#wrong === "first_page_lists") {
      this.#list(found.map((item) => (isId(item) ? item : item.id)));
    }

    return {
      number,
      whole: whole && !(page > 0 && this.#wrong === "whole_only_on_first_page"),
      ...writer.page(found.filter(isObject)),
      removedIds,
      more: more || (found.length > 0 && this.#wrong === "more_on_last_page"),
    };
  }

  #turn(reading: Reading, more: boolean, { shown }: World): void {
    if (more) {
      reading.next += 1;

      if (this.#wrong === "ids_gone_on_first_page") {
        this.#listed.clear();
      }

      if (this.#hadTooMany && this.#wrong === "too_many_forgotten_by_first_page") {
        this.#takeBack();
      }

      if (this.#wrong !== "number_moves_on_first_page") {
        return;
      }
    } else if (this.#wrong !== "last_page_again") {
      this.#reading = null;
    }

    const isKept =
      this.#wrong === "ids_never_gone" || (this.#wrong === "ids_stay_after_whole" && reading.whole);

    if (!isKept) {
      this.#listed.clear();
    }

    if (this.#wrong === "preview_ids_gone_with_answer") {
      this.#guess = [];
    }

    this.#gone.clear();
    this.#number = reading.number;
    this.#numberBefore = reading.number;
    this.#given = Math.max(this.#given, reading.number);
    this.#isNew = this.#hadTooMany && this.#wrong === "too_many_forever";
    this.#hadTooMany = this.#isNew;
    this.#repeats = 0;
    this.#last = shown;
  }

  #start(after: number, { shown, confirmed, deleted }: World): Reading {
    const isLarger = after > this.#number && this.#wrong === "larger_number_accepted";
    const isOwn = after === this.#number || isLarger || this.#wrong === "never_whole";
    const whole = this.#isNew || !isOwn || this.#wrong === "always_whole";
    const objects = this.#wrong === "confirmed_objects" ? confirmed : shown;
    const number = this.#numberAfter(after);

    const reading = {
      after,
      number,
      whole,
      next: 0,
      writer: new PageWriter(this.#wrong, "changes"),
    };

    if (whole) {
      const extra = this.#wrong === "whole_lists_deleted" ? [...deleted].toSorted(inBytes) : [];

      return { ...reading, pages: cut([...objects.values(), ...extra]) };
    }

    const order = this.#wrong === "changes_in_javascript_order" ? inUnits : inBytes;
    const found: Array<OwnObject> = [];
    const removed: Array<string> = [];

    for (const id of [...this.#listed].toSorted(order)) {
      const object = this.#gone.has(id) ? undefined : objects.get(id);
      const last = this.#last.get(id);
      const isSame = JSON.stringify(last) === JSON.stringify(object);

      const isOnlyWriter = !isSame && last && object && contentOf(last) === contentOf(object);

      const isLeftOut =
        (isSame && this.#wrong === "unchanged_left_out") ||
        (isOnlyWriter && this.#wrong === "only_writer_left_out");

      if (object && !isLeftOut) {
        found.push(object);
      }

      const isHidden =
        this.#wrong === "removed_left_out" ||
        (this.#wrong === "never_there_left_out" && !last) ||
        (this.#wrong === "unchanged_left_out" && isSame);

      if (!object && !isHidden) {
        removed.push(id);
      }
    }

    return { ...reading, pages: cut([...found, ...removed]) };
  }

  #numberAfter(after: number): number {
    const largest = this.#wrong === "number_above_both" ? Math.max(after, this.#given) : after;
    const last = this.#wrong === "number_counts_from_one" ? this.#number : largest;

    if (last < lastNumber) {
      return last + 1;
    }

    return this.#wrong === "largest_number_passed" ? 2 : 1;
  }

  #list(ids: ReadonlyArray<string>): void {
    if (this.#isNew) {
      return;
    }

    if (this.#wrong === "only_latest_input") {
      this.#listed.clear();
    }

    for (const id of ids) {
      this.#listed.add(id);
    }

    this.#repeats += ids.length;

    const counted =
      this.#wrong === "cap_counts_repeats"
        ? this.#repeats
        : this.#wrong === "cap_for_each_input"
          ? new Set(ids).size
          : this.#listed.size;

    const off = this.#wrong === "cap_1_early" ? -1 : this.#wrong === "cap_1_late" ? 1 : 0;

    if (counted > maxCount.listedIds + off && this.#wrong !== "no_cap") {
      this.#forget();
    }
  }

  #forget(): void {
    this.#listed.clear();
    this.#isNew = true;
    this.#hadTooMany = true;
    this.#repeats = 0;
  }

  #takeBack(): void {
    this.#number = this.#numberBefore;
    this.#isNew = false;
    this.#hadTooMany = false;
  }
}

/** Puts the known answers of one preview together. */
export class FixtureKnown {
  readonly answers: Array<Answer> = [];
  readonly #wrong: string | undefined;

  constructor(wrong: string | undefined) {
    this.#wrong = wrong;
  }

  add(
    { edit: { clientId, number } }: Proposal,
    outcome: Answer["outcome"],
    first: Answer["outcome"] | undefined,
    isReused: boolean,
    head: number,
  ): void {
    const same = this.answers.findLast(
      (answer) => answer.clientId === clientId && answer.editNumber === number,
    );

    const isHidden =
      this.#wrong === "known_missing" ||
      (this.#wrong === "known_once" && same !== undefined) ||
      (this.#wrong === "known_without_reused" && isReused) ||
      (this.#wrong === "known_refusal_as_nothing" && outcome.case === "refused" && !isReused) ||
      (this.#wrong === "known_forgotten_as_nothing" && outcome.case === "forgotten");

    if (isHidden) {
      return;
    }

    const answer = { clientId, editNumber: number };

    if (this.#wrong === "known_copies_the_last" && same) {
      this.answers.push(same);
    } else if (this.#wrong === "known_ignores_digest" && first) {
      this.answers.push({ ...answer, outcome: first });
    } else if (this.#wrong === "known_position_is_head" && outcome.case === "saved") {
      this.answers.push({ ...answer, outcome: { case: "saved", value: { position: head } } });
    } else {
      this.answers.push({ ...answer, outcome });
    }

    if (this.#wrong === "known_backwards") {
      this.answers.unshift(...this.answers.splice(-1));
    }
  }
}
