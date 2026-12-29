import type { CopyView } from "./core.ts";
import { RuleBroken } from "./failure.ts";
import { decodeEntry, KeptReason, RefusalReason } from "./messages.ts";
import type {
  Author,
  Change,
  Decide,
  Entry,
  Place,
  Point,
  Proposal,
  StoredChange,
  Undo,
  Value,
} from "./messages.ts";
import { byBytes, same } from "./values.ts";

interface Note {
  readonly value: Value;
  readonly writer: Author;
}

type Fields = ReadonlyMap<string, Note>;

type Notes = ReadonlyMap<string, Fields>;

interface RunNotes {
  readonly author: Author;
  readonly state: "open" | "ended" | "undone";
  readonly isUndoable: boolean;
  readonly start: number;
  readonly before: Notes;
  readonly wrote: ReadonlyMap<string, ReadonlyMap<string, Note | null>>;
}

interface Changed {
  readonly position: number;
  readonly run: number;
  readonly before: Changed | undefined;
}

interface ClientNotes {
  readonly floor: number;
  readonly saved: ReadonlyMap<number, number>;
}

interface Places {
  readonly fields: ReadonlyMap<string, number>;
  readonly gone: number;
}

interface Tree {
  readonly place: Place;
  readonly placeWriter: Author;
  readonly placeAt: number;
  readonly point: Point;
  readonly pointWriter: Author;
  readonly pointAt: number;
}

interface Read {
  readonly position: number;
  readonly notes: Notes;
  readonly places: ReadonlyMap<string, Places>;
  readonly trees: ReadonlyMap<string, Tree>;
  readonly changed: ReadonlyMap<string, Changed>;
  readonly runs: ReadonlyMap<number, RunNotes>;
  readonly clients: ReadonlyMap<string, ClientNotes>;
}

/** Section 9 of SPEC.md, as far as the entries alone show it. */
export const runRules = {
  order: "a run has one start before its edits, and nothing after its end or its undo",
  parts: "an undo names each field that the run wrote, once",
  keptWriter: "a field that stays because somebody else changed it always has a writer",
  keptIsOther: "an undo says who wrote what it keeps",
  backIsOwn: "an undo changes only fields whose writer was the run",
  earlier: "a field gets what stood there before the run",
  gone: "directly after an undo, no field has the run as its writer",
  asBefore: "a run that nobody touched leaves its objects as they were",
  floors: "the entries alone say the floor and the saved numbers of each client",
  seen: "an agent never overwrites what it has not seen",
  missed: "only an agent that has not seen a write is refused because of it",
  seenParent: "a saved change found its object where the person saw it",
  held: "no agent and no undo changes what somebody holds",
  free: "only a hold stops an agent or an undo with the reason held",
  end: "a group ends where its work gets too large, and nowhere else",
} as const;

const inOrder = <T>(notes: ReadonlyMap<string, T>): ReadonlyArray<readonly [string, T]> =>
  [...notes].toSorted(([a], [b]) => byBytes(a, b));

const expect = (rule: string, expected: Part, got: Part): void => {
  if (!same(expected, got)) {
    throw new RuleBroken(rule, expected, got);
  }
};

type Part = Parameters<typeof same>[0];

const noPlaces: Places = { fields: new Map(), gone: 0 };

const start: Read = {
  position: 0,
  notes: new Map(),
  places: new Map(),
  trees: new Map(),
  changed: new Map(),
  runs: new Map(),
  clients: new Map(),
};

const noteChanged = (
  { position, changed }: Read,
  ids: ReadonlyArray<string>,
  run: number,
): Read["changed"] => {
  const next = new Map(changed);

  for (const id of ids) {
    next.set(id, { position: position + 1, run, before: next.get(id) });
  }

  return next;
};

const isAlone = ({ changed }: Read, id: string, run: number, from: number): boolean => {
  let one = changed.get(id);

  while (one && one.position > from) {
    if (one.run !== run) {
      return false;
    }

    one = one.before;
  }

  return true;
};

const noteNumber = ({ clients, position }: Read, { kind }: Entry): Read["clients"] => {
  if (kind.case === "unknown" || kind.case === "accessEnded") {
    return clients;
  }

  const { clientId, number, oldestOpenEdit } = kind.value;
  const { floor, saved } = clients.get(clientId) ?? { floor: 1, saved: new Map<number, number>() };
  expect(runRules.floors, Math.max(floor, Math.min(oldestOpenEdit, number)), oldestOpenEdit);

  return new Map(clients).set(clientId, {
    floor: oldestOpenEdit,
    saved: new Map(saved).set(number, position + 1),
  });
};

const follow = (read: Read, entry: Entry): Read => ({
  ...followKind(read, entry),
  clients: noteNumber(read, entry),
});

const followKind = (read: Read, { writers, kind: entry }: Entry): Omit<Read, "clients"> => {
  const [author] = writers;

  if (entry.case === "accessEnded") {
    const runs = new Map(read.runs);

    for (const [id, run] of runs) {
      if (
        entry.value.endsRuns &&
        run.state === "open" &&
        run.author.agent?.personId === entry.value.personId
      ) {
        runs.set(id, { ...run, state: "ended" });
      }
    }

    return { ...read, runs, position: read.position + 1 };
  }

  if (entry.case === "unknown" || !author) {
    throw new Error("a core loaded an entry of no kind or without an author");
  }

  const position = read.position + 1;
  const run = author.agent?.run;

  if (entry.case === "runStarted") {
    expect(runRules.order, position, run);

    const started: RunNotes = {
      author,
      state: "open",
      isUndoable: true,
      start: position,
      before: read.notes,
      wrote: new Map(),
    };

    return { ...read, position, runs: new Map(read.runs).set(position, started) };
  }

  if (run !== undefined) {
    const acting = read.runs.get(run);
    expect(
      runRules.order,
      { author, state: "open" },
      { author: acting?.author, state: acting?.state },
    );
  }

  if (entry.case === "edit") {
    return { position, ...write(read, author, entry.value.changes) };
  }

  const target = read.runs.get(entry.value.run);

  if (!target) {
    throw new RuleBroken(runRules.order, "a run that was started", entry.value.run);
  }

  if (entry.case === "runEnded") {
    expect(runRules.order, "open", target.state);

    return { ...read, position, runs: withState(read, entry.value.run, target, "ended") };
  }

  expect(runRules.order, false, target.state === "undone");

  return { position, ...undo(read, entry.value, target, writers) };
};

const withState = (
  { runs }: Pick<Read, "runs">,
  run: number,
  notes: RunNotes,
  state: RunNotes["state"],
): Read["runs"] => new Map(runs).set(run, { ...notes, state });

const write = (
  read: Read,
  author: Author,
  changes: ReadonlyArray<StoredChange>,
): Omit<Read, "position" | "clients"> => {
  const notes = new Map(read.notes);
  const places = new Map(read.places);
  const position = read.position + 1;
  const ids: Array<string> = [];
  const own = author.agent && read.runs.get(author.agent.run);
  const wrote = new Map(own?.wrote);
  const trees = new Map(read.trees);
  let isUndoable = own?.isUndoable ?? false;

  for (const { kind } of changes) {
    if (kind.case === "created") {
      const { objectId, fields } = kind.value;
      ids.push(objectId);
      const at = new Map(fields.map(({ name }) => [name, position]));
      places.set(objectId, { fields: at, gone: 0 });
      notes.set(
        objectId,
        new Map(fields.map(({ name, value }) => [name, { value, writer: author }])),
      );
      const { place, point } = kind.value;
      const byAuthor = { placeWriter: author, pointWriter: author };
      trees.set(objectId, { place, point, ...byAuthor, placeAt: position, pointAt: position });
      isUndoable = false;
    }

    if (kind.case === "pointSet" || kind.case === "orderSet" || kind.case === "moved") {
      const { objectId } = kind.value;
      const old = trees.get(objectId);

      if (!old) {
        throw new RuleBroken(runRules.order, "an object that is there", objectId);
      }

      const parentId = kind.case === "moved" ? kind.value.place.parentId : old.place.parentId;
      const order = kind.case === "orderSet" ? kind.value.order : null;

      const place =
        kind.case === "moved" ? kind.value.place : { parentId, order: order ?? old.place.order };

      const point = kind.case === "orderSet" ? old.point : kind.value.point;
      ids.push(objectId);
      isUndoable = false;

      trees.set(objectId, {
        place,
        ...(kind.case === "pointSet"
          ? { placeWriter: old.placeWriter, placeAt: old.placeAt }
          : { placeWriter: author, placeAt: position }),
        point,
        ...(kind.case === "orderSet"
          ? { pointWriter: old.pointWriter, pointAt: old.pointAt }
          : { pointWriter: author, pointAt: position }),
      });
    }

    if (kind.case === "fieldSet") {
      const { objectId, field } = kind.value;
      const held = notes.get(objectId)?.get(field.name);
      ids.push(objectId);

      if (!held || !same(held.writer, author)) {
        wrote.set(objectId, new Map(wrote.get(objectId)).set(field.name, held ?? null));
      }

      const { fields, gone } = places.get(objectId) ?? noPlaces;
      places.set(objectId, { fields: new Map(fields).set(field.name, position), gone });
      const note = { value: field.value, writer: author };
      notes.set(objectId, new Map(notes.get(objectId)).set(field.name, note));
    }

    if (kind.case === "deleted") {
      ids.push(kind.value.object.id);
      notes.delete(kind.value.object.id);
      trees.delete(kind.value.object.id);
      isUndoable = false;
    }
  }

  const run = author.agent?.run ?? 0;

  return {
    notes,
    places,
    trees,
    changed: noteChanged(read, ids, run),
    runs: own ? new Map(read.runs).set(run, { ...own, wrote, isUndoable }) : read.runs,
  };
};

const undo = (
  read: Read,
  { run, objects }: Undo,
  target: RunNotes,
  writers: ReadonlyArray<Author>,
): Omit<Read, "position" | "clients"> => {
  const notes = new Map(read.notes);
  const places = new Map(read.places);
  const position = read.position + 1;
  expect(runRules.order, true, target.isUndoable);

  const named = objects.map(({ objectId, back, keptParts }) => {
    const isGone = !read.notes.has(objectId);
    const names = [...back.map(({ name }) => name), ...keptParts.map(({ field }) => field)];

    return [objectId, isGone ? names : names.toSorted(byBytes)];
  });

  const wanted = inOrder(target.wrote).map(([id, fields]) => [
    id,
    read.notes.has(id) ? inOrder(fields).map(([name]) => name) : [""],
  ]);

  expect(runRules.parts, wanted, named);

  for (const { objectId, back, keptParts } of objects) {
    const held = read.notes.get(objectId);

    if (!held) {
      continue;
    }

    const fields = new Map(held);
    const { fields: at, gone } = places.get(objectId) ?? noPlaces;

    places.set(objectId, {
      fields: new Map([...at, ...back.map(({ name }) => [name, position] as const)]),
      gone: back.some(({ value }) => !value) ? position : gone,
    });

    for (const { name, value, writer, replaced } of back) {
      const own = { value: replaced, writer: target.author };
      expect(runRules.backIsOwn, own, held.get(name));

      if (value) {
        fields.set(name, { value, writer: writers[writer - 1] ?? target.author });
      } else {
        fields.delete(name);
      }
    }

    for (const { field, reason, writer: number } of keptParts) {
      const writer = writers[number - 1];
      const now = held.get(field)?.writer;
      expect(runRules.keptWriter, true, writer !== undefined && now !== undefined);
      const isOwn = same(now, target.author);
      const wantedReason = isOwn ? KeptReason.held : KeptReason.changed;
      expect(runRules.keptIsOther, { reason: wantedReason, writer: now }, { reason, writer });
    }

    notes.set(objectId, fields);
  }

  const kept = new Set(
    objects.flatMap(({ objectId, keptParts }) =>
      keptParts.flatMap(({ field, reason }) =>
        reason === KeptReason.held ? [placeOf(objectId, field)] : [],
      ),
    ),
  );

  for (const [id, fields] of notes) {
    const left = [...fields].find(
      ([name, { writer }]) => same(writer, target.author) && !kept.has(placeOf(id, name)),
    );

    expect(runRules.gone, undefined, left && [id, left[0]]);
  }

  for (const [id, wrote] of target.wrote) {
    const isHeld = [...wrote.keys()].some((name) => kept.has(placeOf(id, name)));

    if (!isHeld && isAlone(read, id, run, target.start)) {
      expect(runRules.asBefore, listOf(target.before.get(id)), listOf(notes.get(id)));
    }
  }

  for (const { objectId, back } of objects) {
    for (const { name, value, writer } of back) {
      const earlier = value ? { value, writer: writers[writer - 1] } : null;
      expect(runRules.earlier, target.wrote.get(objectId)?.get(name), earlier);
    }
  }

  const ids = objects.flatMap(({ objectId, back }) => (back.length > 0 ? [objectId] : []));

  return {
    notes,
    places,
    trees: read.trees,
    changed: noteChanged(read, ids, 0),
    runs: withState(read, run, target, "undone"),
  };
};

const placeOf = (id: string, field: string): string => JSON.stringify([id, field]);

const listOf = (fields: Fields | undefined) =>
  fields && inOrder(fields).map(([name, { value, writer }]) => ({ name, value, writer }));

/**
 * Reads the entries alone and notes what each property is and who wrote it. It uses nothing of `document.ts`
 * and `runs.ts` and believes no replaced writer, so a mistake that the core and the model share is
 * seen here.
 */
export class SecondReader {
  #read: Read = start;
  #length = 0;

  startAgain(): void {
    this.#read = start;
    this.#length = 0;
  }

  follow(log: ReadonlyArray<Uint8Array>): void {
    this.#read = after(this.#read, log.slice(this.#length));
    this.#length = log.length;
  }

  /** Each client of which something is saved, with the numbers from its floor on. */
  clients(open: ReadonlyArray<Uint8Array> = []) {
    return inOrder(after(this.#read, open).clients).map(([clientId, { floor, saved }]) => ({
      clientId,
      floor,
      saved: [...saved]
        .filter(([number]) => number >= floor)
        .toSorted(([a], [b]) => a - b)
        .map(([number, position]) => ({ number, position })),
    }));
  }

  /** `taken` is how many of the edits the core decided. `confirmed` is the copy before the group. */
  checkEnd(
    open: ReadonlyArray<Uint8Array>,
    proposals: ReadonlyArray<Proposal>,
    taken: number,
    { objects }: Pick<CopyView, "objects">,
  ): void {
    const unopened = new Map(objects.map((object) => [object.id, sizeOfObject(object)]));
    let read = this.#read;
    let left = open;
    let work = 0;

    for (const [at, proposal] of proposals.entries()) {
      for (const id of objectsOf(read, proposal)) {
        work += unopened.get(id) ?? 0;
        unopened.delete(id);
      }

      if (at > 0 && work > mostWork) {
        expect(runRules.end, at, taken);

        return;
      }

      const [next] = left;
      const entry = next && entryOf(next, proposal);

      if (next && entry) {
        work += sizeOfEntry(entry);
        read = after(read, [next]);
        left = left.slice(1);
      }
    }

    expect(runRules.end, proposals.length, taken);
  }

  /**
   * Holds each answer of a group to what somebody held and what the agent had seen when its edit was
   * decided. An edit is saved when it has the next entry of the group. `refusedNow` gives the reason
   * of an edit that this group refused.
   */
  checkGroup(
    open: ReadonlyArray<Uint8Array>,
    { proposals, heldIds }: Pick<Decide, "proposals" | "heldIds">,
    refusedNow: (proposal: Proposal) => RefusalReason | null,
  ): void {
    const held = new Set(heldIds);
    let read = this.#read;
    let left = open;
    const isBefore = new Set<string>();

    for (const proposal of proposals) {
      const key = JSON.stringify([proposal.edit.clientId, proposal.edit.number]);
      const isCopy = isBefore.has(key);
      isBefore.add(key);
      const isAgent = proposal.sender.agent !== undefined;
      const missed = isAgent && missedBy(read, proposal);
      const isStopped = isAgent && touches(read, proposal, held);
      const [next] = left;
      const entry = next && entryOf(next, proposal);

      if (next && entry) {
        expect(runRules.held, false, isStopped);
        expect(runRules.seen, false, missed);
        checkFrom(read, proposal);
        checkUndo(read, entry, held);
        read = after(read, [next]);
        left = left.slice(1);
        continue;
      }

      const reason = isCopy ? null : refusedNow(proposal);

      if (reason === RefusalReason.held) {
        expect(runRules.free, true, isStopped);
      }

      if (reason === RefusalReason.changed) {
        expect(runRules.missed, true, missed);
        expect(runRules.held, false, isStopped);
      }
    }
  }

  /** The fields after the entries of a group that is still open. */
  fields(open: ReadonlyArray<Uint8Array> = []) {
    const { notes, trees } = after(this.#read, open);

    return inOrder(notes).map(([id, fields]) => ({
      id,
      ...treeOf(trees.get(id)),
      fields: listOf(fields),
    }));
  }
}

const entryOf = (bytes: Uint8Array, { edit }: Proposal): Entry | null => {
  const entry = decodeEntry(bytes);

  return entry.ok &&
    entry.value.kind.case !== "unknown" &&
    entry.value.kind.case !== "accessEnded" &&
    entry.value.kind.value.clientId === edit.clientId &&
    entry.value.kind.value.number === edit.number
    ? entry.value
    : null;
};

const mostWork = 8_388_608;

const objectsOf = ({ runs }: Read, { edit }: Proposal): ReadonlySet<string> => {
  const named = edit.changes.flatMap(({ kind }) =>
    kind.case === "unknown" ? [] : [kind.value.objectId],
  );

  const run = edit.request?.kind.case === "undoRun" && runs.get(edit.request.kind.value.run);
  const wrote = run && run.isUndoable && run.state !== "undone" ? [...run.wrote.keys()] : [];

  return new Set([...named, ...wrote]);
};

const bytesIn = (...texts: ReadonlyArray<string>): number => Buffer.byteLength(texts.join(""));

const sizeOfValue = ({ kind }: Value): number => {
  if (kind.case === "text") {
    return bytesIn(kind.value);
  }

  return kind.case === "data" ? kind.value.length : 0;
};

const total = (sizes: ReadonlyArray<number>): number => sizes.reduce((sum, size) => sum + size, 0);

const sizeOfObject = ({
  id,
  type,
  fields,
}: {
  readonly id: string;
  readonly type: string;
  readonly fields: ReadonlyArray<{ readonly name: string; readonly value: Value }>;
}): number =>
  512 +
  bytesIn(id, type) +
  total(fields.map(({ name, value }) => 256 + bytesIn(name) + sizeOfValue(value)));

const sizeOfChange = ({ kind }: StoredChange): number => {
  switch (kind.case) {
    case "created":
      return sizeOfObject({ ...kind.value, id: kind.value.objectId });
    case "deleted":
      return sizeOfObject(kind.value.object) + 256 * kind.value.ancestors.length;
    case "fieldSet": {
      const { objectId, field, replaced } = kind.value;

      return 256 + bytesIn(objectId, field.name) + sizeOfValue(field.value) + sizeOfValue(replaced);
    }

    case "pointSet":
    case "orderSet":
    case "moved":
      return { pointSet: 256, orderSet: 512, moved: 768 }[kind.case] + bytesIn(kind.value.objectId);
    case "unknown":
      return 0;
  }
};

const sizeOfLine = ({ objectId, back, keptParts }: Undo["objects"][number]): number =>
  256 +
  bytesIn(objectId) +
  total(
    back.map(
      ({ name, value, replaced }) =>
        256 + bytesIn(name) + (value ? sizeOfValue(value) : 0) + sizeOfValue(replaced),
    ),
  ) +
  total(
    keptParts.map(({ field, reason }) =>
      reason === KeptReason.deleted ? 0 : 256 + bytesIn(field),
    ),
  );

const sizeOfEntry = ({ kind }: Entry): number => {
  switch (kind.case) {
    case "edit":
      return 1024 + total(kind.value.changes.map(sizeOfChange));
    case "undo":
      return 1024 + total(kind.value.objects.map(sizeOfLine));
    case "runStarted":
      return 1024 + bytesIn(kind.value.name);
    case "runEnded":
    case "accessEnded":
    case "unknown":
      return 1024;
  }
};

const treeOf = (tree: Tree | undefined) =>
  tree && {
    place: tree.place,
    placeWriter: tree.placeWriter,
    point: tree.point,
    pointWriter: tree.pointWriter,
  };

const pathOf = ({ trees }: Read, id: string): ReadonlyArray<string> => {
  const path: Array<string> = [];

  for (let at = id; trees.has(at); at = trees.get(at)?.place.parentId ?? "") {
    path.push(at);
  }

  return path;
};

const isInHeld = (read: Read, id: string, held: ReadonlySet<string>): boolean =>
  pathOf(read, id).some((one) => held.has(one));

const holdsHeld = (read: Read, id: string, held: ReadonlySet<string>): boolean =>
  read.trees.has(id) && [...held].some((one) => pathOf(read, one).includes(id));

const isStoppedAt = (read: Read, id: string, held: ReadonlySet<string>): boolean =>
  isInHeld(read, id, held) || holdsHeld(read, id, held);

const touches = (read: Read, { edit }: Proposal, held: ReadonlySet<string>): boolean =>
  held.size > 0 &&
  edit.changes.some(({ kind }) => {
    if (kind.case === "unknown") {
      return false;
    }

    const isInto =
      (kind.case === "create" || kind.case === "move") &&
      isInHeld(read, kind.value.place.parentId, held);

    return isInto || (kind.case !== "create" && isStoppedAt(read, kind.value.objectId, held));
  });

const checkFrom = ({ trees }: Read, { edit }: Proposal): void => {
  const parents = new Map([...trees].map(([id, { place }]) => [id, place.parentId]));

  for (const { kind } of edit.changes) {
    if (kind.case === "unknown" || kind.case === "setField") {
      continue;
    }

    const { objectId } = kind.value;

    if (kind.case !== "create" && kind.value.from) {
      expect(runRules.seenParent, kind.value.from.parentId, parents.get(objectId));
    }

    if (kind.case === "create" || kind.case === "move") {
      parents.set(objectId, kind.value.place.parentId);
    }
  }
};

const checkUndo = (read: Read, { kind }: Entry, held: ReadonlySet<string>): void => {
  if (kind.case !== "undo") {
    return;
  }

  for (const { objectId, back, keptParts } of kind.value.objects) {
    if (isStoppedAt(read, objectId, held)) {
      expect(runRules.held, [], back);
    } else {
      const isHeld = keptParts.some(({ reason }) => reason === KeptReason.held);
      expect(runRules.free, false, isHeld);
    }
  }
};

const missedBy = (read: Read, { sender, edit }: Proposal): boolean =>
  edit.changes.some(({ kind, seenUpTo }) => {
    if (kind.case === "create" || kind.case === "unknown") {
      return false;
    }

    const held = read.notes.get(kind.value.objectId);
    const tree = read.trees.get(kind.value.objectId);

    if (!held || !tree) {
      return false;
    }

    const { fields, gone } = read.places.get(kind.value.objectId) ?? noPlaces;

    const isMissed = (writer: Author, at: number): boolean =>
      at > seenUpTo && !(writer.id === sender.id && writer.agent?.run === edit.run);

    const written = namesOf(kind, held);
    const overwrites = overwritten[kind.case];

    return (
      seenUpTo > read.position ||
      (overwrites.includes("place") && isMissed(tree.placeWriter, tree.placeAt)) ||
      (overwrites.includes("point") && isMissed(tree.pointWriter, tree.pointAt)) ||
      (overwrites.includes("gone") && gone > seenUpTo) ||
      written.some((name) => {
        const writer = held.get(name)?.writer;

        return writer ? isMissed(writer, fields.get(name) ?? 0) : gone > seenUpTo;
      })
    );
  });

const overwritten: Readonly<
  Record<"setField" | "setPoint" | "setOrder" | "move" | "delete", ReadonlyArray<string>>
> = {
  setField: [],
  setPoint: ["point"],
  setOrder: ["place"],
  move: ["place", "point"],
  delete: ["place", "point", "gone"],
};

const namesOf = (kind: Change["kind"], held: Fields): ReadonlyArray<string> => {
  if (kind.case === "setField") {
    return [kind.value.field.name];
  }

  return kind.case === "delete" ? [...held.keys()] : [];
};

const after = (read: Read, entries: ReadonlyArray<Uint8Array>): Read =>
  entries.reduce((sum, bytes) => {
    const entry = decodeEntry(bytes);

    if (!entry.ok) {
      throw new Error(`the log has an entry that cannot be read: ${entry.refusal.reason}`);
    }

    return follow(sum, entry.value);
  }, read);

/** The same of a view. A client without anything saved has floor 1, and only refusals. */
export const clientsIn = ({ clients }: Pick<CopyView, "clients">) =>
  clients
    .map(({ clientId, floor, settled }) => ({
      clientId,
      floor,
      saved: settled.flatMap(({ number, outcome }) =>
        outcome.case === "saved" ? [{ number, position: outcome.value.position }] : [],
      ),
    }))
    .filter(({ floor, saved }) => floor !== 1 || saved.length > 0);

export const fieldsIn = ({ objects }: Pick<CopyView, "objects">) =>
  objects.map(({ id, place, placeWriter, point, pointWriter, fields }) => ({
    id,
    ...{ place, placeWriter, point, pointWriter },
    fields: fields.map(({ name, value, writer }) => ({ name, value, writer })),
  }));
