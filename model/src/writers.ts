import type { Author, CanvasObject, StoredChange, Value } from "./messages.ts";

export interface NamedField {
  readonly name: string;
  readonly value: Value;
  readonly writer: Author;
}

/** An object with the author of each field in place of its number. */
export interface NamedObject {
  readonly id: string;
  readonly type: string;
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

export const packObject = ({ id, type, fields }: NamedObject, writers: Writers): CanvasObject => ({
  id,
  type,
  fields: fields.map(({ name, value, writer }) => ({
    name,
    value,
    writer: writers.numberOf(writer),
  })),
});

/** Gives each writer in a stored change another number, in the order of the uses. */
export const renumber = (change: StoredChange, to: (writer: number) => number): StoredChange => {
  const { kind } = change;

  if (kind.case === "fieldSet") {
    const replacedWriter = to(kind.value.replacedWriter);

    return { ...change, kind: { case: "fieldSet", value: { ...kind.value, replacedWriter } } };
  }

  if (kind.case === "deleted") {
    const { object } = kind.value;
    const fields = object.fields.map((field) => ({ ...field, writer: to(field.writer) }));
    const value = { ...kind.value, object: { ...object, fields } };

    return { ...change, kind: { case: "deleted", value } };
  }

  return change;
};
