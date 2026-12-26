import { isTooLarge, plainValue, refused, viewObject } from "./document.ts";
import type { Cover, Document, Held, HeldObject, RefusedChange } from "./document.ts";
import { KeptReason, RefusalReason } from "./messages.ts";
import type { Author, Edit, Kept, Sender, StoredChange, Undo, UndoneObject } from "./messages.ts";
import { byBytes, same } from "./values.ts";
import { plainAuthor, sameAuthor, Writers } from "./writers.ts";

type RunState =
  | { readonly tag: "open" }
  | { readonly tag: "ended" }
  | { readonly tag: "undone"; readonly position: number };

export type Earlier = Omit<Held, "at"> | null;

/** Sections 2 and 5a of SPEC.md. */
export interface Run {
  readonly author: Author;
  readonly state: RunState;
  /** Whether it did something that an undo cannot take back yet. */
  readonly beyondFields: boolean;
  /** Each field that it wrote. */
  readonly wrote: ReadonlyMap<string, ReadonlyMap<string, Earlier>>;
}

export type Runs = ReadonlyMap<number, Run>;

export const noRuns: Runs = new Map();

/** The author of an entry at this position. */
export const authorOf = (
  { id, agent }: Sender,
  { run, request }: Edit,
  position: number,
): Author => {
  const own = request?.kind.case === "startRun" ? position : run;

  return agent ? { id, agent: { run: own, personId: agent.personId } } : { id };
};

export const isOpen = (runs: Runs, run: number): boolean => runs.get(run)?.state.tag === "open";

/** Everybody may act by hand. An agent needs an open run of its own. */
export const mayAct = (runs: Runs, author: Author): boolean => {
  if (!author.agent) {
    return true;
  }

  const run = runs.get(author.agent.run);

  return run !== undefined && run.state.tag === "open" && sameAuthor(run.author, author);
};

export const startRun = (runs: Runs, position: number, author: Author): Runs =>
  new Map(runs).set(position, {
    author: plainAuthor(author),
    state: { tag: "open" },
    beyondFields: false,
    wrote: new Map(),
  });

export const setState = (runs: Runs, number: number, state: RunState): Runs => {
  const run = runs.get(number);

  return run ? new Map(runs).set(number, { ...run, state }) : runs;
};

/** Notes what an edit of a run replaced, for its undo. */
export const noteChanges = (
  runs: Runs,
  [author, ...others]: ReadonlyArray<Author>,
  changes: ReadonlyArray<StoredChange>,
): Runs => {
  const number = author?.agent?.run ?? 0;
  const run = runs.get(number);

  if (!run) {
    return runs;
  }

  let { beyondFields } = run;
  const wrote = new Map(run.wrote);
  const drafts = new Map<string, Map<string, Earlier>>();

  for (const { kind } of changes) {
    if (kind.case !== "fieldSet") {
      beyondFields = true;
      continue;
    }

    const { objectId, field, replaced, replacedWriter } = kind.value;
    const fields = drafts.get(objectId) ?? new Map(run.wrote.get(objectId));
    drafts.set(objectId, fields);
    wrote.set(objectId, fields);
    const writer = others[replacedWriter - 2];

    if (writer) {
      fields.set(field.name, { value: plainValue(replaced), writer });
    } else if (replacedWriter === 0 || !fields.has(field.name)) {
      fields.set(field.name, null);
    }
  }

  return new Map(runs).set(number, { ...run, beyondFields, wrote });
};

export interface Undone {
  readonly tag: "changed";
  readonly document: Document;
  readonly objects: ReadonlyArray<UndoneObject>;
  readonly writers: ReadonlyArray<Author>;
}

/** Section 5a, steps 1 to 4 of an undo. */
export const undoRun = (
  document: Document,
  run: Run | undefined,
  by: Author,
  { position, cover: { isCovered } }: { readonly position: number; readonly cover: Cover },
): Undone | RefusedChange => {
  if (!run) {
    return refused(RefusalReason.runMissing);
  }

  if (run.beyondFields) {
    return refused(RefusalReason.fieldsOnly);
  }

  const writers = new Writers();
  writers.numberOf(by);
  const objects = new Map(document.objects);
  let isAbove = false;

  const lines = [...run.wrote]
    .toSorted(([a], [b]) => byBytes(a, b))
    .map(([objectId, wrote]): UndoneObject => {
      const object = objects.get(objectId);

      if (!object) {
        const gone: Kept = { field: "", reason: KeptReason.deleted, writer: 0 };

        return { objectId, back: [], keptParts: [gone] };
      }

      const names = [...wrote.keys()].toSorted(byBytes);
      const isOwn = (name: string): boolean => isWrittenBy(object, name, run.author);
      const fields = new Map(object.fields);

      const back = names.flatMap((name) => {
        if (!isOwn(name) || isCovered(objectId)) {
          return [];
        }

        const earlier = wrote.get(name) ?? null;
        const replaced = object.fields.get(name)?.value ?? never(name);

        if (earlier) {
          fields.set(name, { ...earlier, at: position });
        } else {
          fields.delete(name);
        }

        return {
          name,
          ...(earlier && { value: earlier.value }),
          writer: earlier ? writers.numberOf(earlier.writer) : 0,
          replaced,
        };
      });

      const keptParts = names.flatMap((name): ReadonlyArray<Kept> => {
        const { writer } = object.fields.get(name) ?? never(name);

        if (!isOwn(name)) {
          return [{ field: name, reason: KeptReason.changed, writer: writers.numberOf(writer) }];
        }

        return isCovered(objectId)
          ? [{ field: name, reason: KeptReason.held, writer: writers.numberOf(writer) }]
          : [];
      });

      const isGone = back.some(({ value }) => !value);
      const next = { ...object, fields, goneAt: isGone ? position : object.goneAt };
      isAbove ||= isTooLarge(viewObject(objectId, next));
      objects.set(objectId, next);

      return { objectId, back, keptParts };
    });

  return isAbove
    ? refused(RefusalReason.objectTooLarge)
    : {
        tag: "changed",
        document: { objects, deleted: document.deleted },
        objects: lines,
        writers: writers.list,
      };
};

const never = (name: string): never => {
  throw new Error(`the run wrote ${name}, and the object does not have it`);
};

const isWrittenBy = ({ fields }: HeldObject, name: string, author: Author): boolean => {
  const held = fields.get(name);

  return held !== undefined && sameAuthor(held.writer, author);
};

const isInOrder = (names: ReadonlyArray<string>): boolean =>
  names.every((name, at) => at === 0 || byBytes(names[at - 1] ?? "", name) < 0);

/** Does what the lines of a stored undo say, or gives null when they do not fit. Section 6. */
export const applyUndo = (
  document: Document,
  { objects: lines }: Undo,
  list: ReadonlyArray<Author>,
  { run, position }: { readonly run: Author; readonly position: number },
): Document | null => {
  const [author] = list;

  if (!author || !isInOrder(lines.map(({ objectId }) => objectId))) {
    return null;
  }

  const used = new Writers();
  used.numberOf(author);
  const objects = new Map(document.objects);

  for (const { objectId, back, keptParts } of lines) {
    if (document.deleted.has(objectId)) {
      const gone: ReadonlyArray<Kept> = [{ field: "", reason: KeptReason.deleted, writer: 0 }];

      if (back.length > 0 || !same(keptParts.map(plainKept), gone)) {
        return null;
      }

      continue;
    }

    const object = document.objects.get(objectId);
    const names = [...back.map(({ name }) => name), ...keptParts.map(({ field }) => field)];
    const isSorted = [names.slice(0, back.length), names.slice(back.length)].every(isInOrder);

    if (!object || names.length === 0 || !isSorted || new Set(names).size < names.length) {
      return null;
    }

    const fields = new Map(object.fields);

    for (const { name, value, writer: number, replaced } of back) {
      const held = object.fields.get(name);
      const writer = list[number - 1];

      if (!held || !sameAuthor(held.writer, run) || !same(held.value, plainValue(replaced))) {
        return null;
      }

      if (!value && number === 0) {
        fields.delete(name);
        continue;
      }

      if (!value || !writer || sameAuthor(writer, run)) {
        return null;
      }

      used.numberOf(writer);
      fields.set(name, { value: plainValue(value), writer: plainAuthor(writer), at: position });
    }

    for (const { field, reason, writer: number } of keptParts) {
      const held = object.fields.get(field);
      const writer = list[number - 1];

      if (!held || !writer || !sameAuthor(held.writer, writer)) {
        return null;
      }

      if (reason !== (sameAuthor(writer, run) ? KeptReason.held : KeptReason.changed)) {
        return null;
      }

      used.numberOf(writer);
    }

    const isGone = back.some(({ value }) => !value);
    const next = { ...object, fields, goneAt: isGone ? position : object.goneAt };

    if (isTooLarge(viewObject(objectId, next))) {
      return null;
    }

    objects.set(objectId, next);
  }

  return same(used.list, list.map(plainAuthor)) ? { objects, deleted: document.deleted } : null;
};

const plainKept = ({ field, reason, writer }: Kept): Kept => ({ field, reason, writer });
