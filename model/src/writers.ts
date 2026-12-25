import type { Author, CanvasObject, Place, Point, StoredChange, Value } from "./messages.ts";

export interface NamedField {
  readonly name: string;
  readonly value: Value;
  readonly writer: Author;
}

/** An object with the author of each property in place of its number. */
export interface NamedObject {
  readonly id: string;
  readonly type: string;
  readonly place: Place;
  readonly placeWriter: Author;
  readonly point: Point;
  readonly pointWriter: Author;
  readonly fields: ReadonlyArray<NamedField>;
}

export const plainAuthor = ({ id, agent }: Author): Author =>
  agent ? { id, agent: { run: agent.run, personId: agent.personId } } : { id };

export const sameAuthor = (a: Author, b: Author): boolean => keyOf(a) === keyOf(b);

const keyOf = ({ id, agent }: Author): string => JSON.stringify([id, agent?.run, agent?.personId]);

/** The writers of one message, each once, in the order of the first use. The first number is 1. */
export class Writers {
  readonly list: Array<Author> = [];
  readonly #numbers = new Map<string, number>();

  has(author: Author): boolean {
    return this.#numbers.has(keyOf(author));
  }

  numberOf(author: Author): number {
    const key = keyOf(author);
    const known = this.#numbers.get(key);

    if (known !== undefined) {
      return known;
    }

    this.list.push(plainAuthor(author));
    this.#numbers.set(key, this.list.length);

    return this.list.length;
  }
}

export const packObject = (object: NamedObject, writers: Writers): CanvasObject => {
  const { id, type, place, point } = object;

  const fields = object.fields.map(({ name, value, writer }) => ({
    name,
    value,
    writer: writers.numberOf(writer),
  }));

  const placeWriter = writers.numberOf(object.placeWriter);
  const pointWriter = writers.numberOf(object.pointWriter);

  return { id, type, fields, place, placeWriter, point, pointWriter };
};

/** Gives each writer in a stored change another number, in the order of the uses. */
export const renumber = (change: StoredChange, to: (writer: number) => number): StoredChange => {
  const { kind } = change;

  if (kind.case === "fieldSet") {
    const replacedWriter = to(kind.value.replacedWriter);

    return { ...change, kind: { case: "fieldSet", value: { ...kind.value, replacedWriter } } };
  }

  if (kind.case === "pointSet") {
    const replacedWriter = to(kind.value.replacedWriter);

    return { ...change, kind: { case: "pointSet", value: { ...kind.value, replacedWriter } } };
  }

  if (kind.case === "orderSet") {
    const replacedWriter = to(kind.value.replacedWriter);

    return { ...change, kind: { case: "orderSet", value: { ...kind.value, replacedWriter } } };
  }

  if (kind.case === "moved") {
    const replacedPlaceWriter = to(kind.value.replacedPlaceWriter);
    const replacedPointWriter = to(kind.value.replacedPointWriter);
    const value = { ...kind.value, replacedPlaceWriter, replacedPointWriter };

    return { ...change, kind: { case: "moved", value } };
  }

  if (kind.case === "deleted") {
    const { object } = kind.value;
    const fields = object.fields.map((field) => ({ ...field, writer: to(field.writer) }));
    const placeWriter = to(object.placeWriter);
    const pointWriter = to(object.pointWriter);
    const value = { ...kind.value, object: { ...object, fields, placeWriter, pointWriter } };

    return { ...change, kind: { case: "deleted", value } };
  }

  return change;
};

/** The numbers of these changes in the order of their use. */
export const usesOf = (changes: ReadonlyArray<StoredChange>): ReadonlyArray<number> => {
  const uses: Array<number> = [];

  for (const change of changes) {
    renumber(change, (writer) => {
      uses.push(writer);

      return writer;
    });
  }

  return uses;
};
