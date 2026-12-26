import type { Work } from "@sanguine.build/client";
import { type WrittenObject, withWriters } from "@sanguine.build/core";
import {
  type Author,
  type Change,
  type Place,
  decodeEntry,
  type EditContent,
  KeptReason,
  type RefusalReason,
  RunEnd,
  type SavedEdit,
  type Sender,
  type StoredChange,
  type Undo,
  type Value,
} from "@sanguine.build/proto/v1";

import { presentHistory } from "./story.ts";
import { idIn, sayOrder, sayPoint, sayText } from "./texts.ts";

/** What somebody asks for: changes, or one request about a run. */
export type Task = Pick<EditContent, "changes" | "run" | "request" | "countsIn">;

/** What a hold can keep an agent from: the cards that it changes, and where it puts something. */
export type Met = { readonly ids: ReadonlyArray<string>; readonly parents: ReadonlyArray<string> };

/** An entry as the journal has it. Its first writer made it. */
export type Stored = SavedEdit & {
  /** What it says about a run. */
  readonly about: string | undefined;
  /** What an undo did to each field. */
  readonly did?: string;
  /** The name of the run that it starts. */
  readonly name: string | undefined;
  readonly author: string;
  readonly writers: ReadonlyArray<Author>;
  readonly savedAt: number;
  readonly isByAgent: boolean;
  readonly met: Met;
  /** The cards that an undo left alone because somebody held them. Only an undo has this. */
  readonly heldBack?: ReadonlySet<string>;
};

export function readStored(bytes: Uint8Array): Stored | undefined {
  const entry = decodeEntry(bytes);

  if (!entry.ok) {
    return undefined;
  }

  const { writers, savedAt, kind } = entry.value;

  const rest = {
    ...{ author: sayWriter(writers[0]), writers, savedAt },
    ...{ isByAgent: writers[0]?.agent !== undefined, met: { ids: [], parents: [] } },
  };

  switch (kind.case) {
    case "edit":
      return {
        ...{ ...kind.value, ...rest, about: undefined, name: undefined },
        met: metBy(kind.value.changes),
      };
    case "runStarted":
      return { ...kind.value, ...rest, changes: [], about: sayStart(kind.value.name) };
    case "runEnded":
      return { ...kind.value, ...rest, changes: [], about: sayRunEnd(kind.value), name: undefined };
    case "undo":
      return {
        ...{ ...kind.value, ...rest, changes: [], about: sayUndo(kind.value.run), name: undefined },
        did: sayUndone(kind.value, writers),
        met: {
          ids: kind.value.objects.flatMap(({ objectId, back }) =>
            back.length > 0 ? [objectId] : [],
          ),
          parents: [],
        },
        heldBack: new Set(
          kind.value.objects.flatMap(({ objectId, keptParts }) =>
            keptParts.some(({ reason }) => reason === KeptReason.held) ? [objectId] : [],
          ),
        ),
      };
    default:
      return undefined;
  }
}

const sayStart = (name: string): string => `start the run "${name}"`;

const sayRunEnd = ({ run, reason }: { run: number; reason: number }): string =>
  `end run ${run}, which is ${Object.entries(RunEnd).find(([, known]) => known === reason)?.[0] ?? "in an unknown way over"}`;

const sayUndo = (run: number): string => `undo run ${run}`;

export const sayAuthor = ({ id, agent }: Author): string =>
  agent === undefined ? id : `${id} in run ${agent.run} for ${agent.personId}`;

const sayWriter = (writer: Author | undefined): string =>
  writer === undefined ? "nobody" : sayAuthor(writer);

type Field = { readonly value: string; readonly writer: string; readonly position: number };

type Placed = Field & { readonly parent: string };

type Card = {
  readonly type: string;
  readonly place: Placed;
  readonly point: Field;
  readonly fields: ReadonlyMap<string, Field>;
  readonly goneAt?: number;
};

type Write = { readonly id: string; readonly name: string; readonly before: Field | undefined };

type Past = {
  readonly author: string;
  readonly writes: ReadonlyArray<Write>;
  readonly hasOnlyFields: boolean;
  readonly undoneAt: number | undefined;
};

/** The judge's own copy of a canvas after some entries. It is never changed. */
export type Canvas = {
  readonly cards: ReadonlyMap<string, Card>;
  readonly deleted: ReadonlySet<string>;
  /** The author of each run that is open. */
  readonly runs: ReadonlyMap<number, string>;
  readonly pasts: ReadonlyMap<number, Past>;
  /** How many entries it has. */
  readonly head: number;
};

export type Reason = keyof typeof RefusalReason;

type Asked = { readonly sender: Sender; readonly task: Task };

type Decision =
  | {
      readonly ok: true;
      readonly canvas: Canvas;
      readonly stored: ReadonlyArray<string>;
      readonly author: string;
    }
  | {
      readonly ok: false;
      readonly reasons: ReadonlySet<Reason>;
      readonly undoneAt?: number;
    };

export type Difference = {
  readonly how: "missing" | "extra" | "changed";
  readonly place: string;
  /** What the page shows there. */
  readonly value: string;
  /** Whether a right value names the edit that wrote it. */
  readonly hasMark: boolean;
};

export const empty: Canvas = {
  ...{ cards: new Map(), deleted: new Set(), runs: new Map(), pasts: new Map() },
  head: 0,
};

const plain = (value: Value | undefined): string =>
  value?.kind.case === "text"
    ? sayText(value.kind.value)
    : `a value of the kind ${value?.kind.case}`;

const sayField = (name: string, { value, writer }: Field): string =>
  `${name}: ${value} by ${writer}`;

const sayBack = (id: string, name: string, from: string, to: Omit<Field, "position"> | undefined) =>
  `${name} of ${id} goes from ${from} back to ${to === undefined ? "nothing" : `${to.value} by ${to.writer}`}`;

const sayStays = (id: string, name: string, writer: string, reason: "changed" | "held"): string =>
  `${name} of ${id} stays by ${writer}, because it is ${reason}`;

const sayIsDeleted = (id: string): string => `${id} stays deleted`;

const sayUndone = ({ objects }: Undo, writers: ReadonlyArray<Author>): string =>
  objects
    .flatMap(({ objectId: id, back, keptParts }) => [
      ...back.map(({ name, value, writer, replaced }) =>
        sayBack(
          ...([id, name, plain(replaced)] as const),
          writer === 0
            ? undefined
            : { value: plain(value), writer: sayWriter(writers[writer - 1]) },
        ),
      ),
      ...keptParts.map(({ field, reason, writer }) =>
        reason === KeptReason.deleted
          ? sayIsDeleted(id)
          : sayStays(
              ...([id, field, sayWriter(writers[writer - 1])] as const),
              reason === KeptReason.held ? "held" : "changed",
            ),
      ),
    ])
    .toSorted()
    .join("; ");

const sayAt = ({ parentId, order }: Place): string => `in "${parentId}" at ${sayOrder(order)}`;

const sayPlaced = ({ parent, value, writer }: Placed): string =>
  `in "${parent}" at ${value} by ${writer}`;

const sayPointed = ({ value, writer }: Field): string => `on ${value} by ${writer}`;

const sayWhere = ({ place, point }: Pick<Card, "place" | "point">): string =>
  `${sayPlaced(place)}, ${sayPointed(point)}`;

const sayAncestors = (all: ReadonlyArray<readonly [id: string, point: string]>): string =>
  all.map(([id, point]) => `, inside ${id} on ${point}`).join("");

const sayCard = (id: string, { type, fields, ...where }: Card): string =>
  `${type} ${id} ${sayWhere(where)} { ${[...fields]
    .map(([name, field]) => sayField(name, field))
    .toSorted()
    .join(", ")} }`;

export const sayCanvas = ({ cards }: Canvas): string =>
  [...cards]
    .map(([id, card]) => sayCard(id, card))
    .toSorted()
    .join("\n") || "nothing";

const cardOf = ({
  type,
  fields,
  place,
  placeWriter,
  point,
  pointWriter,
}: Omit<WrittenObject, "id">): Card => ({
  type,
  place: {
    ...{ parent: place.parentId, value: sayOrder(place.order) },
    ...{ writer: sayAuthor(placeWriter), position: 0 },
  },
  point: { value: sayPoint(point), writer: sayAuthor(pointWriter), position: 0 },
  fields: new Map(
    fields.map(({ name, value, writer }) => [
      name,
      { value: plain(value), writer: sayAuthor(writer), position: 0 },
    ]),
  ),
});

export function sayChange({ kind }: Change | StoredChange): string {
  switch (kind.case) {
    case "create":
    case "created": {
      const { objectId, type, fields, place, point } = kind.value;

      return `create ${type} ${objectId} ${sayAt(place)}, on ${sayPoint(point)}: ${fields.map(({ name, value }) => `${name} = ${plain(value)}`).join(", ")}`;
    }

    case "setField":
    case "fieldSet": {
      const { objectId, field } = kind.value;

      return `set ${field.name} of ${objectId} to ${plain(field.value)}`;
    }

    case "move":
    case "moved": {
      const { objectId, place, point } = kind.value;

      return `move ${objectId} ${sayAt(place)}, on ${sayPoint(point)}`;
    }

    case "setPoint":
    case "pointSet":
      return `drag ${kind.value.objectId} to ${sayPoint(kind.value.point)}`;
    case "setOrder":
    case "orderSet":
      return `order ${kind.value.objectId} at ${sayOrder(kind.value.order)}`;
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
    case "move":
    case "moved":
    case "setPoint":
    case "pointSet":
    case "setOrder":
    case "orderSet":
    case "delete":
      return kind.value.objectId;
    case "deleted":
      return kind.value.object.id;
    default:
      return "";
  }
};

export const metBy = (changes: ReadonlyArray<Change | StoredChange>): Met => ({
  ids: changes.flatMap((change) =>
    change.kind.case === "create" || change.kind.case === "created" ? [] : [objectIn(change)],
  ),
  parents: changes.flatMap(({ kind }) => {
    switch (kind.case) {
      case "create":
      case "created":
      case "move":
      case "moved":
        return kind.value.place.parentId === "" ? [] : [kind.value.place.parentId];
      default:
        return [];
    }
  }),
});

export const say = (changes: ReadonlyArray<Change | StoredChange>): string =>
  changes.map(sayChange).join("; ");

const sayRequest = ({ kind }: NonNullable<Task["request"]>): string => {
  switch (kind.case) {
    case "startRun":
      return sayStart(kind.value.name);
    case "endRun":
      return sayRunEnd(kind.value);
    case "undoRun":
      return sayUndo(kind.value.run);
    default:
      return "a request that no story makes";
  }
};

/** Two tasks that say the same are the same. */
export const sayTask = ({ changes, run, request }: Task): string =>
  `${run === 0 ? "" : `in run ${run}: `}${request === undefined ? say(changes) : sayRequest(request)}`;

/** An undo or an end of a run is done by whoever did it first (E14). */
export function isDoneBy({ request }: Task, { about }: Stored): boolean {
  switch (request?.kind.case) {
    case "undoRun":
      return about === sayUndo(request.kind.value.run);
    case "endRun": {
      const { run } = request.kind.value;

      return about === sayUndo(run) || about?.startsWith(`end run ${run},`) === true;
    }

    default:
      return false;
  }
}

/** What an item of a page is about. Whatever names a run also names the history of that number (E11). */
export function taskOf(work: Work, history = ""): Task {
  switch (work.kind) {
    case "changes":
      return {
        ...{ changes: work.changes, run: work.run ?? 0 },
        countsIn: work.countsIn ?? (work.run === undefined ? "" : history),
      };
    case "start": {
      const { name, plannedObjects } = work;

      return {
        ...{ changes: [], run: 0, countsIn: "" },
        request: { kind: { case: "startRun", value: { name, plannedObjects } } },
      };
    }

    case "end": {
      const { target, reason } = work;

      return {
        ...{ changes: [], run: work.run ?? 0, countsIn: history },
        request: { kind: { case: "endRun", value: { run: target, reason: RunEnd[reason] } } },
      };
    }

    case "undo":
      return {
        ...{ changes: [], run: work.run ?? 0, countsIn: history },
        request: { kind: { case: "undoRun", value: { run: work.target } } },
      };
  }
}

/** An agent is another author in each run. */
export const authorIn = ({ id, agent }: Sender, run: number): string =>
  sayAuthor(agent === undefined ? { id } : { id, agent: { ...agent, run } });

/** What an entry says, with the work that it replaced (E13). */
export const sayEntry = ({ changes, writers, about, did }: Stored): string =>
  did ??
  about ??
  changes
    .map((change) => {
      const { kind } = change;

      if (kind.case === "fieldSet") {
        const { replaced, replacedWriter } = kind.value;

        return `${sayChange(change)}, before: ${replacedWriter === 0 && replaced.kind.case === "nothing" ? "nothing" : `${plain(replaced)} by ${sayWriter(writers[replacedWriter - 1])}`}`;
      }

      if (kind.case === "moved") {
        const { replacedPlace, replacedPlaceWriter, replacedPoint, replacedPointWriter } =
          kind.value;

        return `${sayChange(change)}, before: ${sayAt(replacedPlace)} by ${sayWriter(writers[replacedPlaceWriter - 1])}, on ${sayPoint(replacedPoint)} by ${sayWriter(writers[replacedPointWriter - 1])}`;
      }

      if (kind.case === "pointSet") {
        const { replaced, replacedWriter } = kind.value;

        return `${sayChange(change)}, before: on ${sayPoint(replaced)} by ${sayWriter(writers[replacedWriter - 1])}`;
      }

      if (kind.case === "orderSet") {
        const { replaced, replacedWriter } = kind.value;

        return `${sayChange(change)}, before: ${sayOrder(replaced)} by ${sayWriter(writers[replacedWriter - 1])}`;
      }

      if (kind.case === "deleted") {
        const { object, ancestors } = kind.value;
        const whole = withWriters({ objects: [object], writers });
        const names = object.fields.map(({ name }) => name);

        const isSorted = names.every(
          (name, index) => index === 0 || (names[index - 1] ?? "") < name,
        );

        return `${sayChange(change)}, before: ${whole.map((each) => sayCard(each.id, cardOf(each))).join()}${sayAncestors(ancestors.map(({ id, point }) => [id, sayPoint(point)]))}${isSorted ? "" : ", with its fields in a wrong order"}`;
      }

      return sayChange(change);
    })
    .join("; ");

const no = (...reasons: ReadonlyArray<Reason>): Decision => ({
  ok: false,
  reasons: new Set(reasons),
});

const isRightEnd = ({ kind }: NonNullable<Task["request"]>): boolean =>
  kind.case !== "endRun" ||
  [RunEnd.finished, RunEnd.stopped, RunEnd.failed].some((known) => known === kind.value.reason);

function decideUndo(
  canvas: Canvas,
  target: number,
  author: string,
  held: ReadonlySet<string>,
): Decision {
  const past = canvas.pasts.get(target);
  const position = canvas.head + 1;

  if (past === undefined) {
    return no("runMissing");
  }

  if (!past.hasOnlyFields) {
    return no("fieldsOnly");
  }

  const cards = new Map(canvas.cards);
  const stored = new Set<string>();

  for (const { id, name } of past.writes) {
    const card = canvas.cards.get(id);
    const now = card?.fields.get(name);

    if (card === undefined) {
      stored.add(sayIsDeleted(id));
    } else if (now?.writer !== past.author) {
      stored.add(sayStays(id, name, now?.writer ?? "nobody", "changed"));
    } else if (held.has(id)) {
      stored.add(sayStays(id, name, now.writer, "held"));
    } else {
      const to = past.writes.findLast(
        (write) => write.id === id && write.name === name && write.before?.writer !== past.author,
      )?.before;

      const { fields, ...rest } = cards.get(id) ?? card;
      const next = new Map(fields);

      if (to === undefined) {
        next.delete(name);
      } else {
        next.set(name, { ...to, position });
      }

      cards.set(id, { ...rest, fields: next, ...(to === undefined && { goneAt: position }) });
      stored.add(sayBack(id, name, now.value, to));
    }
  }

  const runs = new Map(canvas.runs);

  runs.delete(target);

  return {
    ...{ ok: true, stored: [...stored].toSorted(), author },
    canvas: {
      ...{ ...canvas, cards, runs, head: position },
      pasts: new Map(canvas.pasts).set(target, { ...past, undoneAt: position }),
    },
  };
}

function decideRequest(
  canvas: Canvas,
  { sender, task }: Asked,
  { kind }: NonNullable<Task["request"]>,
  held: ReadonlySet<string>,
): Decision {
  const head = canvas.head + 1;
  const runs = new Map(canvas.runs);

  if (kind.case === "startRun" && sender.agent !== undefined && task.run === 0) {
    const author = authorIn(sender, head);

    const past = { author, writes: [], hasOnlyFields: true, undoneAt: undefined };

    runs.set(head, author);

    return {
      ...{ ok: true, stored: [sayRequest({ kind })], author },
      canvas: { ...canvas, runs, head, pasts: new Map(canvas.pasts).set(head, past) },
    };
  }

  if (kind.case === "undoRun") {
    return decideUndo(canvas, kind.value.run, authorIn(sender, task.run), held);
  }

  if (kind.case !== "endRun") {
    return no("unknownKind");
  }

  return runs.delete(kind.value.run)
    ? {
        ...{ ok: true, canvas: { ...canvas, runs, head }, stored: [sayRequest({ kind })] },
        author: authorIn(sender, task.run),
      }
    : no("runEnded");
}

function overwrites(card: Card, { kind }: Change): ReadonlyArray<Field> {
  switch (kind.case) {
    case "setField": {
      const field = card.fields.get(kind.value.field.name);

      return field === undefined ? [] : [field];
    }

    case "setPoint":
      return [card.point];
    case "setOrder":
      return [card.place];
    case "move":
      return [card.place, card.point];
    case "delete":
      return [card.place, card.point, ...card.fields.values()];
    default:
      return [];
  }
}

const isUnseen = ({ cards, head }: Canvas, { changes }: Task, author: string): boolean =>
  changes.some((change) => {
    const { kind, seenUpTo: seen } = change;
    const card = kind.case === "create" ? undefined : cards.get(objectIn(change));

    const meetsGone =
      kind.case === "delete" ||
      (kind.case === "setField" && card?.fields.has(kind.value.field.name) === false);

    return (
      card !== undefined &&
      (seen > head ||
        (meetsGone && (card.goneAt ?? 0) > seen) ||
        overwrites(card, change).some(
          ({ writer, position }) => writer !== author && position > seen,
        ))
    );
  });

type Cards = ReadonlyMap<string, Card>;

const maxLevels = 64;

function ancestorsOf(cards: Cards, id: string): Array<string> {
  const found: Array<string> = [];

  for (let at = cards.get(id)?.place.parent ?? ""; at !== "" && !found.includes(at);) {
    found.push(at);
    at = cards.get(at)?.place.parent ?? "";
  }

  return found;
}

const childrenOf = (cards: Cards, parent: string): Array<string> =>
  [...cards].flatMap(([id, { place }]) => (place.parent === parent ? [id] : []));

const heightOf = (cards: Cards, id: string): number =>
  1 + Math.max(0, ...childrenOf(cards, id).map((child) => heightOf(cards, child)));

function whyNotIn(
  cards: Cards,
  deleted: ReadonlySet<string>,
  id: string,
  parent: string,
): Reason | undefined {
  if (parent === "") {
    return undefined;
  }

  if (deleted.has(parent)) {
    return "parentDeleted";
  }

  if (!cards.has(parent)) {
    return "parentMissing";
  }

  const above = [parent, ...ancestorsOf(cards, parent)];

  if (above.includes(id)) {
    return "wouldLoop";
  }

  return above.length + heightOf(cards, id) > maxLevels ? "tooDeep" : undefined;
}

/**
 * Decides one edit by the rules, without the product: all of it or nothing. A run counts only in the
 * history in which it began (E11).
 */
export function decide(
  canvas: Canvas,
  { sender, task }: Asked,
  held: ReadonlySet<string> = new Set(),
): Decision {
  const { changes, run, request, countsIn } = task;
  const cards = new Map(canvas.cards);
  const deleted = new Set(canvas.deleted);
  const stored: Array<string> = [];
  const author = authorIn(sender, run);
  const position = canvas.head + 1;
  const writes: Array<Write> = [];

  const isInOldRun = run !== 0 && countsIn !== presentHistory;

  const undoneAt =
    !isInOldRun && request?.kind.case === "undoRun"
      ? canvas.pasts.get(request.kind.value.run)?.undoneAt
      : undefined;

  if (undoneAt !== undefined) {
    return { ok: false, reasons: new Set(), undoneAt };
  }

  if (changes.length === 0 && request === undefined) {
    return no("noChanges");
  }

  if (request !== undefined && (changes.length > 0 || !isRightEnd(request))) {
    return no("unknownKind");
  }

  const mayAct =
    !isInOldRun && (sender.agent === undefined ? run === 0 : canvas.runs.get(run) === author);

  if (request?.kind.case !== "startRun" && !mayAct) {
    return no("runEnded");
  }

  if (request !== undefined) {
    return decideRequest(canvas, { sender, task }, request, held);
  }

  if (sender.agent !== undefined && isUnseen(canvas, task, author)) {
    return no("changed");
  }

  const wrote = (value: string): Field => ({ value, writer: author, position });

  for (const change of changes) {
    const { kind } = change;
    const objectId = objectIn(change);

    if (kind.case === "create") {
      const { type, fields, place, point } = kind.value;

      const reason: Reason | undefined = deleted.has(objectId)
        ? "objectDeleted"
        : cards.has(objectId)
          ? "objectExists"
          : (whyNotIn(cards, deleted, objectId, place.parentId) ??
            (new Set(fields.map(({ name }) => name)).size < fields.length
              ? "fieldTwice"
              : undefined));

      if (reason !== undefined) {
        return no(reason === "wouldLoop" ? "parentMissing" : reason);
      }

      cards.set(objectId, {
        type,
        place: { ...wrote(sayOrder(place.order)), parent: place.parentId },
        point: wrote(sayPoint(point)),
        fields: new Map(fields.map(({ name, value }) => [name, wrote(plain(value))])),
      });
      stored.push(sayChange(change));
      continue;
    }

    const card = cards.get(objectId);

    if (card === undefined) {
      return no(deleted.has(objectId) ? "objectDeleted" : "objectMissing");
    }

    const from = kind.case === "setField" || kind.case === "unknown" ? undefined : kind.value.from;

    if (from !== undefined && from.parentId !== card.place.parent) {
      return no("moved");
    }

    switch (kind.case) {
      case "setPoint":
        cards.set(objectId, { ...card, point: wrote(sayPoint(kind.value.point)) });
        stored.push(`${sayChange(change)}, before: ${sayPointed(card.point)}`);
        break;
      case "setOrder":
        cards.set(objectId, {
          ...card,
          place: { ...wrote(sayOrder(kind.value.order)), parent: card.place.parent },
        });
        stored.push(`${sayChange(change)}, before: ${card.place.value} by ${card.place.writer}`);
        break;
      case "move": {
        const { place, point } = kind.value;
        const reason = whyNotIn(cards, deleted, objectId, place.parentId);

        if (reason !== undefined) {
          return no(reason);
        }

        cards.set(objectId, {
          ...card,
          place: { ...wrote(sayOrder(place.order)), parent: place.parentId },
          point: wrote(sayPoint(point)),
        });
        stored.push(`${sayChange(change)}, before: ${sayWhere(card)}`);
        break;
      }

      case "delete": {
        if (childrenOf(cards, objectId).length > 0) {
          return no("hasChildren");
        }

        const above = ancestorsOf(cards, objectId).map(
          (id) => [id, cards.get(id)?.point.value ?? "nothing"] as const,
        );

        cards.delete(objectId);
        deleted.add(objectId);
        stored.push(
          `${sayChange(change)}, before: ${sayCard(objectId, card)}${sayAncestors(above)}`,
        );
        break;
      }

      case "setField": {
        const { name, value } = kind.value.field;
        const before = card.fields.get(name);

        writes.push({ id: objectId, name, before });
        cards.set(objectId, {
          ...card,
          fields: new Map(card.fields).set(name, wrote(plain(value))),
        });
        stored.push(
          `${sayChange(change)}, before: ${before === undefined ? "nothing" : `${before.value} by ${before.writer}`}`,
        );
        break;
      }

      default:
        return no("unknownKind");
    }
  }

  const past = canvas.pasts.get(run);
  const pasts = new Map(canvas.pasts);

  if (past !== undefined) {
    pasts.set(run, {
      ...past,
      writes: [...past.writes, ...writes],
      hasOnlyFields: past.hasOnlyFields && writes.length === changes.length,
    });
  }

  return {
    ...{ ok: true, canvas: { ...canvas, cards, deleted, pasts, head: position } },
    ...{ stored, author },
  };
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

  return { ...empty, cards };
}

export function compare(seen: Canvas, expected: Canvas): Array<Difference> {
  const found: Array<Difference> = [];

  for (const id of new Set([...expected.cards.keys(), ...seen.cards.keys()])) {
    const [is, must] = [seen.cards.get(id), expected.cards.get(id)];

    if (is === undefined || must === undefined) {
      found.push({
        ...{ how: is === undefined ? "missing" : "extra", place: id, hasMark: true },
        value: [...(is?.fields.values() ?? [])][0]?.value ?? "",
      });
      continue;
    }

    const change = (what: string, value: string, hasMark = false): void => {
      found.push({ how: "changed", place: `${what} of ${id}`, value, hasMark });
    };

    if (is.type !== must.type) {
      change("the type", is.type, true);
    }

    if (is.place.parent !== must.place.parent) {
      change("the group", is.place.parent === "" ? "the canvas" : is.place.parent);
    } else if (is.place.value !== must.place.value) {
      change("the order", is.place.value);
    } else if (is.place.writer !== must.place.writer) {
      change("who placed it", is.place.writer);
    }

    if (is.point.value !== must.point.value) {
      change("the point", is.point.value);
    } else if (is.point.writer !== must.point.writer) {
      change("who dragged it", is.point.writer);
    }

    for (const name of new Set([...must.fields.keys(), ...is.fields.keys()])) {
      const [now, right] = [is.fields.get(name), must.fields.get(name)];

      if (now?.value !== right?.value || now?.writer !== right?.writer) {
        found.push({
          how: now === undefined ? "missing" : right === undefined ? "extra" : "changed",
          ...{ place: `${name} of ${id}`, value: now?.value ?? "", hasMark: true },
        });
      }
    }
  }

  return found;
}

/** Every change of a story but a delete carries the id of its edit, and a run has it in its name. */
export const marksOf = ({ changes, name }: Pick<Stored, "changes" | "name">): Set<number> =>
  new Set(
    changes
      .flatMap(({ kind }) => {
        switch (kind.case) {
          case "created":
            return kind.value.fields.map(({ value }) => plain(value));
          case "fieldSet":
            return [plain(kind.value.field.value)];
          case "moved":
          case "pointSet":
            return [sayPoint(kind.value.point)];
          case "orderSet":
            return [sayOrder(kind.value.order)];
          default:
            return [];
        }
      })
      .concat(name ?? [])
      .map(idIn),
  );
