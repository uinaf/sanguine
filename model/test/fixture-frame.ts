import type {
  Author,
  CanvasObject,
  Place,
  Point,
  StoredChange,
  StoredField,
  Value,
} from "../src/messages.ts";

/** Each one breaks one sentence of SPEC.md about authors, writers, times or the format. */
export const wrongFrames = {
  same_id_is_same: "takes two authors with the same id for one",
  run_ignored: "takes two runs of an agent for one author",
  person_ignored: "takes one run for two people for one author",
  agent_lost: "gives an agent as a person who works by hand",
  person_lost: "gives the agent itself as the person responsible for it",
  author_not_first: "puts the author at the end of the list",
  author_must_be_named: "leaves out an author that no change names",
  author_twice: "lists the author again as a replaced writer",
  writer_twice: "lists a replaced writer for each use",
  last_field_first: "numbers the writers of a deleted object from its last field on",
  unused_writer: "lists every writer of an object that is changed",
  nobody_is_the_author: "gives 1 for a field that nobody wrote",
  nothing_has_no_writer: "gives 0 for a field that was set to nothing",
  new_writer_as_replaced: "gives the author as the writer that it replaces",
  time_goes_on: "gives each entry of a group a later time",
  time_corrected: "never gives an older time than before",
  time_left_out: "stores 1 for every time",
  older_time_refuses: "refuses an edit that comes at an older time",
  older_time_refused: "does not load an entry with an older time",
  old_format: "writes format 2",
  older_format_loaded: "loads an entry of format 2",
  newer_format_loaded: "loads an entry of format 4",
  writers_in_size: "counts the writers in the size of an entry",
  page_writer_twice: "lists a writer on a page for each use",
  numbers_from_2: "gives the first writer of a page the number 2",
  one_list_for_all_pages: "goes on with one list of writers over all pages of a copy",
  one_list_for_all_changes: "goes on with one list of writers over all pages of an answer",
  empty_page_names_somebody: "names the last writer on a page without objects",
  only_writer_left_out: "does not say that only a writer changed",
  unknown_entry_skipped: "loads an entry of an unknown kind as one without changes",
  unreadable_entry_skipped: "loads an entry that it cannot read as one without changes",
  unknown_field_refused: "does not load an entry with an unknown field",
  run_for_two_refused: "does not load a run for two authors",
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
  readonly place: Place;
  readonly placeWriter: Author;
  readonly point: Point;
  readonly pointWriter: Author;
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

  /** The writers of a place and a point, in this order. */
  both(place: Author, point: Author): readonly [place: number, point: number] {
    if (this.#wrong === "one_writer_for_place_and_point") {
      return [this.place(place), this.place(place)];
    }

    if (this.#wrong === "point_writer_before_place") {
      const last = this.place(point);

      return [this.place(place), last];
    }

    return [this.place(place), this.place(point)];
  }

  object(own: OwnObject): CanvasObject {
    const { id, type, fields, place, point } = own;

    if (fields.length === 0 && this.#wrong === "empty_object_names_nobody") {
      return { id, type, fields: [], place, placeWriter: 1, point, pointWriter: 1 };
    }

    if (this.#wrong === "place_writer_before_fields") {
      this.place(own.placeWriter);
    }

    const written = this.fields(fields);
    const [placeWriter, pointWriter] = this.both(own.placeWriter, own.pointWriter);

    return { id, type, fields: written, place, placeWriter, point, pointWriter };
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
export const numbersIn = (change: StoredChange): ReadonlyArray<number> => {
  const numbers: Array<number> = [];

  renumbered(change, (number) => {
    numbers.push(number);

    return number;
  });

  return numbers;
};

const renumbered = (change: StoredChange, to: (number: number) => number): StoredChange => {
  const { kind } = change;

  switch (kind.case) {
    case "fieldSet":
      return {
        kind: { ...kind, value: { ...kind.value, replacedWriter: to(kind.value.replacedWriter) } },
      };
    case "pointSet":
      return {
        kind: { ...kind, value: { ...kind.value, replacedWriter: to(kind.value.replacedWriter) } },
      };
    case "orderSet":
      return {
        kind: { ...kind, value: { ...kind.value, replacedWriter: to(kind.value.replacedWriter) } },
      };
    case "moved": {
      const replacedPlaceWriter = to(kind.value.replacedPlaceWriter);
      const replacedPointWriter = to(kind.value.replacedPointWriter);

      return {
        kind: { ...kind, value: { ...kind.value, replacedPlaceWriter, replacedPointWriter } },
      };
    }

    case "deleted": {
      const { object } = kind.value;
      const fields = object.fields.map((field) => ({ ...field, writer: to(field.writer) }));
      const placeWriter = to(object.placeWriter);
      const pointWriter = to(object.pointWriter);
      const value = { ...kind.value, object: { ...object, fields, placeWriter, pointWriter } };

      return { kind: { ...kind, value } };
    }

    case "created":
    case "unknown":
      return change;
  }
};

/** The entry with its author last on the list. */
export const authorLast = (writers: ReadonlyArray<Author>, change: StoredChange): StoredChange => {
  const placeOf = (number: number): number =>
    number === 0 ? 0 : number === 1 ? writers.length : number - 1;

  return renumbered(change, placeOf);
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
    const onPages = [
      "same_id_is_same",
      "run_ignored",
      "person_ignored",
      "agent_lost",
      "person_lost",
      "place_writer_before_fields",
      "point_writer_before_place",
      "empty_object_names_nobody",
    ];

    if (this.#wrong === "page_writer_twice") {
      return new Names("writer_twice");
    }

    return new Names(onPages.includes(this.#wrong ?? "") ? this.#wrong : undefined);
  }

  page(own: ReadonlyArray<OwnObject>): PageOfObjects {
    if (!this.#isOneList) {
      this.#names = this.#newNames();
    }

    const names = this.#names;
    const off = this.#wrong === "numbers_from_2" ? 1 : 0;

    const objects = own.map((one) => {
      const object = names.object(one);

      return {
        ...object,
        fields: object.fields.map((field) => ({ ...field, writer: field.writer + off })),
        placeWriter: object.placeWriter + off,
        pointWriter: object.pointWriter + off,
      };
    });

    const isNamed = names.list.length === 0 && this.#wrong === "empty_page_names_somebody";
    const writers = isNamed ? [this.#last ?? { id: "somebody" }] : [...names.list];
    this.#last = writers.at(-1);

    return { objects, writers };
  }
}
