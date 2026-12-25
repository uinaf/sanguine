import { type WrittenObject, withWriters } from "@sanguine.build/core";
import {
  type Author,
  type Change,
  decodeEntry,
  type RefusalReason,
  type SavedEdit,
  type StoredChange,
  type Value,
} from "@sanguine.build/proto/v1";

/** An entry as the journal has it. Its first writer made it. */
export type Stored = SavedEdit & {
  readonly author: string;
  readonly writers: ReadonlyArray<Author>;
  readonly savedAt: number;
};

export function readStored(bytes: Uint8Array): Stored | undefined {
  const entry = decodeEntry(bytes);

  if (!entry.ok || entry.value.kind.case !== "edit") {
    return undefined;
  }

  const { writers, savedAt, kind } = entry.value;

  return { ...kind.value, author: sayWriter(writers[0]), writers, savedAt };
}

export const sayAuthor = ({ id, agent }: Author): string =>
  agent === undefined ? id : `${id} in run ${agent.run} for ${agent.personId}`;

const sayWriter = (writer: Author | undefined): string =>
  writer === undefined ? "nobody" : sayAuthor(writer);

type Field = { readonly value: string; readonly writer: string };

type Card = { readonly type: string; readonly fields: ReadonlyMap<string, Field> };

/** The judge's own copy of a canvas after some entries. It is never changed. */
export type Canvas = {
  readonly cards: ReadonlyMap<string, Card>;
  readonly deleted: ReadonlySet<string>;
};

export type Reason = keyof typeof RefusalReason;

type Decision =
  | { readonly ok: true; readonly canvas: Canvas; readonly stored: ReadonlyArray<string> }
  | { readonly ok: false; readonly reasons: ReadonlySet<Reason> };

export type Difference = {
  readonly how: "missing" | "extra" | "changed";
  readonly place: string;
  /** What the page shows there. */
  readonly value: string;
};

export const empty: Canvas = { cards: new Map(), deleted: new Set() };

const plain = (value: Value | undefined): string =>
  value?.kind.case === "text" ? value.kind.value : `a value of the kind ${value?.kind.case}`;

const sayField = (name: string, { value, writer }: Field): string =>
  `${name}: ${value} by ${writer}`;

const sayCard = (id: string, { type, fields }: Card): string =>
  `${type} ${id} { ${[...fields]
    .map(([name, field]) => sayField(name, field))
    .toSorted()
    .join(", ")} }`;

export const sayCanvas = ({ cards }: Canvas): string =>
  [...cards]
    .map(([id, card]) => sayCard(id, card))
    .toSorted()
    .join("\n") || "nothing";

const cardOf = ({ type, fields }: Omit<WrittenObject, "id">): Card => ({
  type,
  fields: new Map(
    fields.map(({ name, value, writer }) => [
      name,
      { value: plain(value), writer: sayAuthor(writer) },
    ]),
  ),
});

export function sayChange({ kind }: Change | StoredChange): string {
  switch (kind.case) {
    case "create":
    case "created": {
      const { objectId, type, fields } = kind.value;

      return `create ${type} ${objectId}: ${fields.map(({ name, value }) => `${name} = ${plain(value)}`).join(", ")}`;
    }

    case "setField":
    case "fieldSet": {
      const { objectId, field } = kind.value;

      return `set ${field.name} of ${objectId} to ${plain(field.value)}`;
    }

    case "delete":
      return `delete ${kind.value.objectId}`;
    case "deleted":
      return `delete ${kind.value.object.id}`;
    default:
      return "a change of an unknown kind";
  }
}

/** The card that a change is about. */
export const objectIn = ({ kind }: Change | StoredChange): string => {
  switch (kind.case) {
    case "create":
    case "created":
    case "setField":
    case "fieldSet":
    case "delete":
      return kind.value.objectId;
    case "deleted":
      return kind.value.object.id;
    default:
      return "";
  }
};

export const say = (changes: ReadonlyArray<Change | StoredChange>): string =>
  changes.map(sayChange).join("; ");

/** What an entry says, with the work that it replaced (E13). */
export const sayEntry = ({ changes, writers }: Stored): string =>
  changes
    .map((change) => {
      const { kind } = change;

      if (kind.case === "fieldSet") {
        const { replaced, replacedWriter } = kind.value;

        return `${sayChange(change)}, before: ${replacedWriter === 0 ? "nothing" : `${plain(replaced)} by ${sayWriter(writers[replacedWriter - 1])}`}`;
      }

      if (kind.case === "deleted") {
        const whole = withWriters({ objects: [kind.value.object], writers });

        return `${sayChange(change)}, before: ${whole.map((each) => sayCard(each.id, cardOf(each))).join()}`;
      }

      return sayChange(change);
    })
    .join("; ");

const no = (...reasons: ReadonlyArray<Reason>): Decision => ({
  ok: false,
  reasons: new Set(reasons),
});

/** Decides one edit by the rules, without the product: all of it or nothing. */
export function decide(canvas: Canvas, author: string, changes: ReadonlyArray<Change>): Decision {
  const cards = new Map(canvas.cards);
  const deleted = new Set(canvas.deleted);
  const stored: Array<string> = [];

  if (changes.length === 0) {
    return no("noChanges");
  }

  for (const change of changes) {
    const { kind } = change;

    if (kind.case === "create") {
      const { objectId, type, fields } = kind.value;

      const reasons: ReadonlyArray<Reason> = [
        ...(deleted.has(objectId) ? (["objectDeleted"] as const) : []),
        ...(cards.has(objectId) ? (["objectExists"] as const) : []),
        ...(new Set(fields.map(({ name }) => name)).size < fields.length
          ? (["fieldTwice"] as const)
          : []),
      ];

      if (reasons.length > 0) {
        return no(...reasons);
      }

      cards.set(objectId, {
        type,
        fields: new Map(
          fields.map(({ name, value }) => [name, { value: plain(value), writer: author }]),
        ),
      });
      stored.push(sayChange(change));
    } else if (kind.case === "setField" || kind.case === "delete") {
      const { objectId } = kind.value;
      const card = cards.get(objectId);

      if (card === undefined) {
        return no(deleted.has(objectId) ? "objectDeleted" : "objectMissing");
      }

      if (kind.case === "delete") {
        cards.delete(objectId);
        deleted.add(objectId);
        stored.push(`${sayChange(change)}, before: ${sayCard(objectId, card)}`);
      } else {
        const { name, value } = kind.value.field;
        const before = card.fields.get(name);

        cards.set(objectId, {
          ...card,
          fields: new Map(card.fields).set(name, { value: plain(value), writer: author }),
        });
        stored.push(
          `${sayChange(change)}, before: ${before === undefined ? "nothing" : `${before.value} by ${before.writer}`}`,
        );
      }
    } else {
      return no("unknownKind");
    }
  }

  return { ok: true, canvas: { cards, deleted }, stored };
}

/** What a page shows. An object or a field that is listed twice gets a name of its own. */
export function shown(objects: ReadonlyArray<WrittenObject>): Canvas {
  const cards = new Map<string, Card>();

  for (const { id, ...rest } of objects) {
    const card = cardOf(rest);

    cards.set(cards.has(id) ? `${id} again` : id, {
      ...card,
      type: card.fields.size < rest.fields.length ? `${card.type} with a field twice` : card.type,
    });
  }

  return { cards, deleted: new Set() };
}

export function compare(seen: Canvas, expected: Canvas): Array<Difference> {
  const found: Array<Difference> = [];

  for (const id of new Set([...expected.cards.keys(), ...seen.cards.keys()])) {
    const [is, must] = [seen.cards.get(id), expected.cards.get(id)];

    if (is === undefined || must === undefined) {
      found.push({
        how: is === undefined ? "missing" : "extra",
        place: id,
        value: [...(is?.fields.values() ?? [])][0]?.value ?? "",
      });
      continue;
    }

    if (is.type !== must.type) {
      found.push({ how: "changed", place: `the type of ${id}`, value: is.type });
    }

    for (const name of new Set([...must.fields.keys(), ...is.fields.keys()])) {
      const [now, right] = [is.fields.get(name), must.fields.get(name)];

      if (now?.value !== right?.value || now?.writer !== right?.writer) {
        found.push({
          how: now === undefined ? "missing" : right === undefined ? "extra" : "changed",
          place: `${name} of ${id}`,
          value: now?.value ?? "",
        });
      }
    }
  }

  return found;
}

/** Every change of a story carries the id of its edit in its values. */
export const marksOf = ({ changes }: Pick<Stored, "changes">): Set<number> =>
  new Set(
    changes
      .flatMap(({ kind }) => {
        switch (kind.case) {
          case "created":
            return kind.value.fields.map(({ value }) => plain(value));
          case "fieldSet":
            return [plain(kind.value.field.value)];
          default:
            return [];
        }
      })
      .map(idIn),
  );

export const idIn = (text: string): number => Number(/^edit (\d+)$/u.exec(text)?.[1] ?? Number.NaN);
