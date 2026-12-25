import type { Work } from "@sanguine.build/client";
import { type WrittenObject, withWriters } from "@sanguine.build/core";
import {
  type Author,
  type Change,
  decodeEntry,
  type EditContent,
  type RefusalReason,
  RunEnd,
  type SavedEdit,
  type Sender,
  type StoredChange,
  type Value,
} from "@sanguine.build/proto/v1";

import { idIn, sayText } from "./texts.ts";

/** What somebody asks for: changes, or one request about a run. */
export type Task = Pick<EditContent, "changes" | "run" | "request" | "countsIn">;

/** An entry as the journal has it. Its first writer made it. */
export type Stored = SavedEdit & {
  /** What it says about a run. */
  readonly about: string | undefined;
  /** The name of the run that it starts. */
  readonly name: string | undefined;
  readonly author: string;
  readonly writers: ReadonlyArray<Author>;
  readonly savedAt: number;
};

export function readStored(bytes: Uint8Array): Stored | undefined {
  const entry = decodeEntry(bytes);

  if (!entry.ok) {
    return undefined;
  }

  const { writers, savedAt, kind } = entry.value;
  const rest = { author: sayWriter(writers[0]), writers, savedAt };

  switch (kind.case) {
    case "edit":
      return { ...kind.value, ...rest, about: undefined, name: undefined };
    case "runStarted":
      return { ...kind.value, ...rest, changes: [], about: sayStart(kind.value.name) };
    case "runEnded":
      return { ...kind.value, ...rest, changes: [], about: sayRunEnd(kind.value), name: undefined };
    default:
      return undefined;
  }
}

const sayStart = (name: string): string => `start the run "${name}"`;

const sayRunEnd = ({ run, reason }: { run: number; reason: number }): string =>
  `end run ${run}, which is ${Object.entries(RunEnd).find(([, known]) => known === reason)?.[0] ?? "in an unknown way over"}`;

export const sayAuthor = ({ id, agent }: Author): string =>
  agent === undefined ? id : `${id} in run ${agent.run} for ${agent.personId}`;

const sayWriter = (writer: Author | undefined): string =>
  writer === undefined ? "nobody" : sayAuthor(writer);

type Field = { readonly value: string; readonly writer: string; readonly position: number };

type Card = { readonly type: string; readonly fields: ReadonlyMap<string, Field> };

/** The judge's own copy of a canvas after some entries. It is never changed. */
export type Canvas = {
  readonly cards: ReadonlyMap<string, Card>;
  readonly deleted: ReadonlySet<string>;
  /** The author of each run that is open. */
  readonly runs: ReadonlyMap<number, string>;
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
  | { readonly ok: false; readonly reasons: ReadonlySet<Reason> };

export type Difference = {
  readonly how: "missing" | "extra" | "changed";
  readonly place: string;
  /** What the page shows there. */
  readonly value: string;
};

export const empty: Canvas = { cards: new Map(), deleted: new Set(), runs: new Map(), head: 0 };

const plain = (value: Value | undefined): string =>
  value?.kind.case === "text"
    ? sayText(value.kind.value)
    : `a value of the kind ${value?.kind.case}`;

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
      { value: plain(value), writer: sayAuthor(writer), position: 0 },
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

const sayRequest = ({ kind }: NonNullable<Task["request"]>): string => {
  switch (kind.case) {
    case "startRun":
      return sayStart(kind.value.name);
    case "endRun":
      return sayRunEnd(kind.value);
    default:
      return "a request that no story makes";
  }
};

/** Two tasks that say the same are the same. */
export const sayTask = ({ changes, run, request }: Task): string =>
  `${run === 0 ? "" : `in run ${run}: `}${request === undefined ? say(changes) : sayRequest(request)}`;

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
export const sayEntry = ({ changes, writers, about }: Stored): string =>
  about ??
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

const isRightEnd = ({ kind }: NonNullable<Task["request"]>): boolean =>
  kind.case !== "endRun" ||
  [RunEnd.finished, RunEnd.stopped, RunEnd.failed].some((known) => known === kind.value.reason);

function decideRequest(
  canvas: Canvas,
  { sender, task }: Asked,
  { kind }: NonNullable<Task["request"]>,
): Decision {
  const head = canvas.head + 1;
  const runs = new Map(canvas.runs);

  if (kind.case === "startRun" && sender.agent !== undefined && task.run === 0) {
    const author = authorIn(sender, head);

    runs.set(head, author);

    return { ok: true, canvas: { ...canvas, runs, head }, stored: [sayRequest({ kind })], author };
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

const isUnseen = ({ cards, head }: Canvas, { changes, countsIn }: Task, author: string): boolean =>
  changes.some(({ kind, seenUpTo }) => {
    const card =
      kind.case === "setField" || kind.case === "delete"
        ? cards.get(kind.value.objectId)
        : undefined;

    const seen = countsIn === "" ? 0 : seenUpTo;

    return (
      card !== undefined &&
      (seen > head ||
        [...card.fields].some(
          ([name, { writer, position }]) =>
            (kind.case === "delete" ||
              (kind.case === "setField" && kind.value.field.name === name)) &&
            writer !== author &&
            position > seen,
        ))
    );
  });

/** Decides one edit by the rules, without the product: all of it or nothing. */
export function decide(canvas: Canvas, { sender, task }: Asked): Decision {
  const { changes, run, request } = task;
  const cards = new Map(canvas.cards);
  const deleted = new Set(canvas.deleted);
  const stored: Array<string> = [];
  const author = authorIn(sender, run);
  const position = canvas.head + 1;

  if (changes.length === 0 && request === undefined) {
    return no("noChanges");
  }

  if (request !== undefined && (changes.length > 0 || !isRightEnd(request))) {
    return no("unknownKind");
  }

  const mayAct = sender.agent === undefined ? run === 0 : canvas.runs.get(run) === author;

  if (request?.kind.case !== "startRun" && !mayAct) {
    return no("runEnded");
  }

  if (request !== undefined) {
    return decideRequest(canvas, { sender, task }, request);
  }

  if (sender.agent !== undefined && isUnseen(canvas, task, author)) {
    return no("changed");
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
          fields.map(({ name, value }) => [
            name,
            { value: plain(value), writer: author, position },
          ]),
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
          fields: new Map(card.fields).set(name, { value: plain(value), writer: author, position }),
        });
        stored.push(
          `${sayChange(change)}, before: ${before === undefined ? "nothing" : `${before.value} by ${before.writer}`}`,
        );
      }
    } else {
      return no("unknownKind");
    }
  }

  return {
    ...{ ok: true, canvas: { ...canvas, cards, deleted, head: position } },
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

/** Every change of a story carries the id of its edit in its values, and a run in its name. */
export const marksOf = ({ changes, name }: Pick<Stored, "changes" | "name">): Set<number> =>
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
      .concat(name ?? [])
      .map(idIn),
  );
