import { type WrittenObject, withWriters } from "@sanguine.build/core";
import {
  type Author,
  type Change,
  decodeEntry,
  type Place,
  type Point,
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

type Card = {
  readonly type: string;
  readonly parentId: string;
  readonly place: Field;
  readonly point: Field;
  readonly fields: ReadonlyMap<string, Field>;
};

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

/** A story writes the number of its edit into each order key and each point. */
export const orderOf = (id: number): Uint8Array => Uint8Array.of(id >> 8, id & 255);

export const pointOf = (id: number): Point => ({ x: id, y: -id });

const plainPoint = ({ x, y }: Omit<Point, "unknown">): string =>
  x === -y ? `edit ${x}` : `${x} ${y}`;

const plainOrder = (order: Uint8Array): string => {
  const [high = 0, low = 0] = order;

  return order.length === 2
    ? `edit ${high * 256 + low}`
    : `the order key ${Buffer.from(order).toString("hex")}`;
};

const plainPlace = ({ parentId, order }: Omit<Place, "unknown">): string =>
  `${parentId === "" ? "" : `in ${parentId}, `}${plainOrder(order)}`;

const sayField = (name: string, { value, writer }: Field): string =>
  `${name}: ${value} by ${writer}`;

const partsOf = ({ place, point, fields }: Card): ReadonlyMap<string, Field> =>
  new Map([...fields, ["its place", place], ["its point", point]]);

const sayCard = (id: string, card: Card): string =>
  `${card.type} ${id} { ${[...partsOf(card)]
    .map(([name, field]) => sayField(name, field))
    .toSorted()
    .join(", ")} }`;

export const sayCanvas = ({ cards }: Canvas): string =>
  [...cards]
    .map(([id, card]) => sayCard(id, card))
    .toSorted()
    .join("\n") || "nothing";

const cardOf = ({ type, fields, ...at }: Omit<WrittenObject, "id">): Card => ({
  type,
  parentId: at.place.parentId,
  place: { value: plainPlace(at.place), writer: sayAuthor(at.placeWriter) },
  point: { value: plainPoint(at.point), writer: sayAuthor(at.pointWriter) },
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
      const { objectId, type, place, point, fields } = kind.value;

      return `create ${type} ${objectId}: ${[
        ...fields.map(({ name, value }) => `${name} = ${plain(value)}`),
        `its place = ${plainPlace(place)}`,
        `its point = ${plainPoint(point)}`,
      ].join(", ")}`;
    }

    case "setPoint":
    case "pointSet":
      return `put ${kind.value.objectId} to the point ${plainPoint(kind.value.point)}`;
    case "setOrder":
    case "orderSet":
      return `give ${kind.value.objectId} ${plainOrder(kind.value.order)} as its order key`;
    case "move":
    case "moved": {
      const { objectId, place, point } = kind.value;

      return `move ${objectId} to ${plainPlace(place)} at ${plainPoint(point)}`;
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
    case "setPoint":
    case "pointSet":
    case "setOrder":
    case "orderSet":
    case "move":
    case "moved":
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

const sayAncestors = (ancestors: ReadonlyArray<{ id: string; point: string }>): string =>
  ancestors.map(({ id, point }) => `, inside ${id} at ${point}`).join("");

/** What an entry says, with the work that it replaced (E13). */
export const sayEntry = ({ changes, writers }: Stored): string => {
  const by = (writer: number) => `by ${sayWriter(writers[writer - 1])}`;

  return changes
    .map((change) => {
      const { kind } = change;

      if (kind.case === "fieldSet") {
        const { replaced, replacedWriter } = kind.value;

        return `${sayChange(change)}, before: ${replacedWriter === 0 ? "nothing" : `${plain(replaced)} ${by(replacedWriter)}`}`;
      }

      if (kind.case === "pointSet") {
        return `${sayChange(change)}, before: ${plainPoint(kind.value.replaced)} ${by(kind.value.replacedWriter)}`;
      }

      if (kind.case === "orderSet") {
        return `${sayChange(change)}, before: ${plainOrder(kind.value.replaced)} ${by(kind.value.replacedWriter)}`;
      }

      if (kind.case === "moved") {
        const { replacedPlace, replacedPlaceWriter, replacedPoint, replacedPointWriter } =
          kind.value;

        return `${sayChange(change)}, before: ${plainPlace(replacedPlace)} ${by(replacedPlaceWriter)} at ${plainPoint(replacedPoint)} ${by(replacedPointWriter)}`;
      }

      if (kind.case === "deleted") {
        const whole = withWriters({ objects: [kind.value.object], writers });

        const ancestors = kind.value.ancestors.map(({ id, point }) => ({
          id,
          point: plainPoint(point),
        }));

        return `${sayChange(change)}, before: ${whole.map((each) => sayCard(each.id, cardOf(each))).join()}${sayAncestors(ancestors)}`;
      }

      return sayChange(change);
    })
    .join("; ");
};

type Ancestor = { readonly id: string; readonly point: string };

function ancestorsIn(cards: ReadonlyMap<string, Card>, parentId: string): Array<Ancestor> {
  const card = cards.get(parentId);

  return card === undefined
    ? []
    : [{ id: parentId, point: card.point.value }, ...ancestorsIn(cards, card.parentId)];
}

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

  const wrongParent = (id: string): ReadonlyArray<Reason> =>
    id === "" || cards.has(id) ? [] : [deleted.has(id) ? "parentDeleted" : "parentMissing"];

  for (const change of changes) {
    const { kind } = change;

    if (kind.case === "create") {
      const { objectId, type, place, point, fields } = kind.value;

      const [reason]: ReadonlyArray<Reason> = [
        ...(deleted.has(objectId) ? (["objectDeleted"] as const) : []),
        ...(cards.has(objectId) ? (["objectExists"] as const) : []),
        ...wrongParent(place.parentId),
        ...(new Set(fields.map(({ name }) => name)).size < fields.length
          ? (["fieldTwice"] as const)
          : []),
      ];

      if (reason !== undefined) {
        return no(reason);
      }

      cards.set(objectId, {
        ...{ type, parentId: place.parentId },
        place: { value: plainPlace(place), writer: author },
        point: { value: plainPoint(point), writer: author },
        fields: new Map(
          fields.map(({ name, value }) => [name, { value: plain(value), writer: author }]),
        ),
      });
      stored.push(sayChange(change));
    } else if (kind.case !== "unknown") {
      const { objectId } = kind.value;
      const card = cards.get(objectId);

      if (card === undefined) {
        return no(deleted.has(objectId) ? "objectDeleted" : "objectMissing");
      }

      if (kind.case !== "setField" && (kind.value.from ?? card).parentId !== card.parentId) {
        return no("moved");
      }

      const { place, point } = card;

      if (kind.case === "delete") {
        if ([...cards.values()].some(({ parentId }) => parentId === objectId)) {
          return no("hasChildren");
        }

        cards.delete(objectId);
        deleted.add(objectId);
        stored.push(
          `${sayChange(change)}, before: ${sayCard(objectId, card)}${sayAncestors(ancestorsIn(cards, card.parentId))}`,
        );
      } else if (kind.case === "setPoint") {
        cards.set(objectId, {
          ...card,
          point: { value: plainPoint(kind.value.point), writer: author },
        });
        stored.push(`${sayChange(change)}, before: ${point.value} by ${point.writer}`);
      } else if (kind.case === "setOrder") {
        const { parentId } = card;
        const was = place.value.replace(/^in .*, /u, "");

        cards.set(objectId, {
          ...card,
          place: { value: plainPlace({ parentId, order: kind.value.order }), writer: author },
        });
        stored.push(`${sayChange(change)}, before: ${was} by ${place.writer}`);
      } else if (kind.case === "move") {
        const { parentId } = kind.value.place;
        const [reason] = wrongParent(parentId);

        if (reason !== undefined) {
          return no(reason);
        }

        if ([parentId, ...ancestorsIn(cards, parentId).map(({ id }) => id)].includes(objectId)) {
          return no("wouldLoop");
        }

        cards.set(objectId, {
          ...{ ...card, parentId },
          place: { value: plainPlace(kind.value.place), writer: author },
          point: { value: plainPoint(kind.value.point), writer: author },
        });
        stored.push(
          `${sayChange(change)}, before: ${place.value} by ${place.writer} at ${point.value} by ${point.writer}`,
        );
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
        value: is?.point.value ?? "",
      });
      continue;
    }

    if (is.type !== must.type) {
      found.push({ how: "changed", place: `the type of ${id}`, value: is.type });
    }

    const [parts, rightParts] = [partsOf(is), partsOf(must)];

    for (const name of new Set([...rightParts.keys(), ...parts.keys()])) {
      const [now, right] = [parts.get(name), rightParts.get(name)];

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
          case "pointSet":
          case "moved":
            return [plainPoint(kind.value.point)];
          case "orderSet":
            return [plainOrder(kind.value.order)];
          default:
            return [];
        }
      })
      .map(idIn),
  );

export const idIn = (text: string): number =>
  Number(/(?:^|, )edit (\d+)$/u.exec(text)?.[1] ?? Number.NaN);
