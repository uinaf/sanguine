import type { Author, CanvasObject, StoredChange, StoredField, Value } from "../src/messages.ts";

/** Each one breaks one sentence of SPEC.md about authors, writers, times or the format. */
export const wrongFrames = {
  same_id_is_same: "takes two authors with the same id for one",
  run_ignored: "takes two runs of an agent for one author",
  person_ignored: "loads a writer that is responsible to another person",
  agent_lost: "gives an agent as a person who works by hand",
  person_lost: "gives the agent itself as the person responsible for it",
  author_not_first: "puts the author at the end of the list",
  author_must_be_named: "leaves out an author that no change names",
  author_twice: "lists the author again as a replaced writer",
  writer_twice: "lists a replaced writer for each use",
  last_field_first: "numbers the writers of a deleted object from its last field on",
  written_order: "numbers the writers of a deleted object in the order in which its fields came",
  created_nothing_left_out: "does not keep a field that a new object has as nothing",
  unused_writer: "lists every writer of an object that is changed",
  nobody_is_the_author: "gives 1 for a field that nobody wrote",
  nothing_has_no_writer: "gives 0 for a field that was set to nothing",
  new_writer_as_replaced: "gives the author as the writer that it replaces",
  time_goes_on: "gives each entry of a group a later time",
  time_corrected: "never gives an older time than before",
  time_left_out: "stores 1 for every time",
  older_time_refuses: "refuses an edit that comes at an older time",
  older_time_refused: "does not load an entry with an older time",
  old_format: "writes format 1",
  older_format_loaded: "loads an entry of format 2",
  newer_format_loaded: "loads an entry of format 4",
  writers_in_size: "counts the writers in the size of an entry",
  page_writer_twice: "lists a writer on a page for each use",
  numbers_from_2: "gives the first writer of a page the number 2",
  one_list_for_all_pages: "goes on with one list of writers over all pages of a copy",
  one_list_for_all_changes: "goes on with one list of writers over all pages of an answer",
  empty_page_names_somebody: "names the last writer on a page without fields",
  only_writer_left_out: "does not say that only the writer of a field changed",
  unknown_entry_skipped: "loads an entry of an unknown kind as one without changes",
  unreadable_entry_skipped: "loads an entry that it cannot read as one without changes",
  unknown_field_refused: "does not load an entry with an unknown field",
  list_not_compared: "does not compare the list of a loaded entry",
  numbers_not_compared: "does not compare the replaced writers of a loaded entry",
  deleted_writers_not_compared: "does not compare the writers in a deleted object that it loads",
  unused_not_seen: "loads an entry with a writer that nobody uses",
  order_not_compared: "loads an entry whose writers are in another order",
  twice_not_seen: "loads an entry with a writer that is there twice",
} as const;

export type WrongFrame = keyof typeof wrongFrames;

export const isWrongFrame = (name: string): name is WrongFrame => Object.hasOwn(wrongFrames, name);

/** As the fixture holds it: with the author, never with a number. */
export interface OwnField {
  readonly name: string;
  readonly value: Value;
  readonly writer: Author;
}

export interface OwnObject {
  readonly id: string;
  readonly type: string;
  readonly fields: ReadonlyArray<OwnField>;
}

export const sameAuthor = (a: Author, b: Author | undefined): boolean =>
  a.id === b?.id && a.agent?.run === b.agent?.run && a.agent?.personId === b.agent?.personId;

/** The list of writers of one message, while it is written. */
export class Names {
  readonly list: Array<Author> = [];
  readonly #wrong: string | undefined;
  readonly #places = new Map<string, number>();

  constructor(wrong: string | undefined, author?: Author) {
    this.#wrong = wrong;

    if (author) {
      this.place(author);
    }
  }

  place(author: Author): number {
    const key = this.#keyOf(author);
    const known = this.#places.get(key);
    const isAgain = known === 1 ? this.#wrong === "author_twice" : this.#wrong === "writer_twice";

    if (known !== undefined && !isAgain) {
      return known;
    }

    this.list.push(this.#kept(author));
    this.#places.set(key, known ?? this.list.length);

    return this.list.length;
  }

  field({ name, value, writer }: OwnField): StoredField {
    return { name, value, writer: this.place(writer) };
  }

  fields(fields: ReadonlyArray<OwnField>): ReadonlyArray<StoredField> {
    if (this.#wrong !== "last_field_first") {
      return fields.map((field) => this.field(field));
    }

    return fields
      .toReversed()
      .map((field) => this.field(field))
      .toReversed();
  }

  #keyOf({ id, agent }: Author): string {
    const isRunless = this.#wrong === "run_ignored" || this.#wrong === "same_id_is_same";
    const isPersonless = this.#wrong === "person_ignored" || this.#wrong === "same_id_is_same";
    const kind = agent && this.#wrong !== "same_id_is_same" ? "agent" : "hand";

    return JSON.stringify([
      id,
      kind,
      isRunless ? null : agent?.run,
      isPersonless ? null : agent?.personId,
    ]);
  }

  #kept({ id, agent }: Author): Author {
    if (!agent || this.#wrong === "agent_lost") {
      return { id };
    }

    const { run, personId } = agent;

    return { id, agent: { run, personId: this.#wrong === "person_lost" ? id : personId } };
  }
}

/** The numbers of a change in the order of their use. */
export const numbersIn = ({ kind }: StoredChange): ReadonlyArray<number> => {
  if (kind.case === "fieldSet") {
    return [kind.value.replacedWriter];
  }

  return kind.case === "deleted" ? kind.value.object.fields.map(({ writer }) => writer) : [];
};

/** The entry with its author last on the list. */
export const authorLast = (writers: ReadonlyArray<Author>, change: StoredChange): StoredChange => {
  const placeOf = (number: number): number =>
    number === 0 ? 0 : number === 1 ? writers.length : number - 1;

  if (change.kind.case === "fieldSet") {
    const replacedWriter = placeOf(change.kind.value.replacedWriter);

    return { kind: { case: "fieldSet", value: { ...change.kind.value, replacedWriter } } };
  }

  if (change.kind.case === "deleted") {
    const { object } = change.kind.value;
    const fields = object.fields.map((field) => ({ ...field, writer: placeOf(field.writer) }));

    return { kind: { case: "deleted", value: { object: { ...object, fields } } } };
  }

  return change;
};

export interface PageOfObjects {
  readonly objects: ReadonlyArray<CanvasObject>;
  readonly writers: ReadonlyArray<Author>;
}

/** Writes the objects of the pages of one reading. */
export class PageWriter {
  readonly #wrong: string | undefined;
  readonly #isOneList: boolean;
  #names: Names;
  #last: Author | undefined;

  constructor(wrong: string | undefined, of: "copy" | "changes") {
    this.#wrong = wrong;
    this.#isOneList =
      wrong === (of === "copy" ? "one_list_for_all_pages" : "one_list_for_all_changes");
    this.#names = this.#newNames();
  }

  #newNames(): Names {
    const ofAuthors = [
      "same_id_is_same",
      "run_ignored",
      "person_ignored",
      "agent_lost",
      "person_lost",
    ];

    if (this.#wrong === "page_writer_twice") {
      return new Names("writer_twice");
    }

    return new Names(ofAuthors.includes(this.#wrong ?? "") ? this.#wrong : undefined);
  }

  page(own: ReadonlyArray<OwnObject>): PageOfObjects {
    if (!this.#isOneList) {
      this.#names = this.#newNames();
    }

    const names = this.#names;
    const off = this.#wrong === "numbers_from_2" ? 1 : 0;

    const objects = own.map(({ id, type, fields }) => ({
      id,
      type,
      fields: names.fields(fields).map((field) => ({ ...field, writer: field.writer + off })),
    }));

    const isNamed = names.list.length === 0 && this.#wrong === "empty_page_names_somebody";
    const writers = isNamed ? [this.#last ?? { id: "somebody" }] : [...names.list];
    this.#last = writers.at(-1);

    return { objects, writers };
  }
}
