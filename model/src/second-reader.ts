import type { CopyView } from "./core.ts";
import { RuleBroken } from "./failure.ts";
import { decodeEntry, KeptReason, RefusalReason, RunEnd } from "./messages.ts";
import type {
  Author,
  Change,
  Decide,
  Edit,
  Entry,
  Place,
  Point,
  Proposal,
  StoredChange,
  Undo,
  Value,
} from "./messages.ts";
import { byBytes, same, textSize } from "./values.ts";

interface Note {
  readonly value: Value;
  readonly writer: Author;
}

type Fields = ReadonlyMap<string, Note>;

type Notes = ReadonlyMap<string, Fields>;

interface Write {
  readonly kind: "created" | "fieldSet" | "pointSet" | "orderSet" | "moved" | "deleted";
  readonly field: string;
  readonly note: Note | null;
  readonly tree: Tree | null;
  readonly fields: Fields;
  readonly above: ReadonlyArray<{ readonly id: string; readonly point: Point }>;
  readonly before: Write | undefined;
}

interface RunNotes {
  readonly author: Author;
  readonly state: "open" | "ended" | "undone";
  readonly closed: number;
  readonly start: number;
  readonly before: Pick<Read, "notes" | "trees">;
  readonly wrote: ReadonlyMap<string, Write>;
  readonly hasChanged: boolean;
}

interface Changed {
  readonly position: number;
  readonly run: number;
  readonly before: Changed | undefined;
}

interface ClientNotes {
  readonly floor: number;
  readonly saved: ReadonlyMap<number, number>;
  readonly last: { readonly position: number; readonly time: number };
}

interface Places {
  readonly fields: ReadonlyMap<string, number>;
  readonly gone: number;
}

interface Tree {
  readonly type: string;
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
  readonly stops: ReadonlyMap<string, number>;
  readonly ends: ReadonlyMap<string, number>;
}

type Canvas = Omit<Read, "clients" | "stops" | "ends">;

/** Section 9 of SPEC.md, as far as the entries alone show it. */
export const runRules = {
  order: "a run has one start before its edits, and nothing after its end or its undo",
  lines: "an undo names only objects that the run wrote",
  hidden: "everything that the run wrote goes back, or the undo says why not",
  earlier: "what goes back is the newest work of somebody else",
  mark: "a mark says who wrote what stays, and why",
  others: "an undo loses nobody's work",
  needless: "nothing stays that could go back",
  returned: "each object that the run deleted comes back, and nothing else does",
  elsewhere: "an object that comes back elsewhere lies in the nearest place above it",
  removed: "an object goes only if the run made it and nobody else's work is in it",
  asBefore: "a run that nobody touched leaves everything as it was",
  open: "only a run that is not open is the reason run_ended",
  recent: "only the newest 1,000 closed runs can be undone",
  roomy: "the first edit of a run always has room",
  forgotten: "only a client that saved nothing for more than 24 hours is forgotten",
  floors: "the entries alone say the floor and the saved numbers of each client",
  seen: "an agent never overwrites what it has not seen",
  missed: "only an agent that has not seen a write is refused because of it",
  seenParent: "a saved change found its object where the person saw it",
  held: "no agent and no undo changes what somebody holds",
  free: "only a hold stops an agent or an undo with the reason held",
  access: "the entries alone say whose access ended",
  over: "nothing is decided under a pass from before the end of access of its person",
  allowed: "an edit is saved only if its pass allows it",
  forbidden: "only an edit that its pass does not allow is refused because of it",
  stopped: "after a Stop, an agent starts only with a newer pass",
  unstopped: "only a Stop makes an agent need a newer pass",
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
  stops: new Map(),
  ends: new Map(),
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

<<<<<<< HEAD
const noteNumber = ({ clients, position }: Read, { kind, savedAt: time }: Entry): Read["clients"] => {
  if (
    kind.case === "unknown" ||
    kind.case === "accessEnded" ||
    kind.case === "clientsForgotten"
  ) {
=======
const noteNumber = ({ clients, position }: Read, { kind }: Entry): Read["clients"] => {
  if (kind.case === "unknown" || kind.case === "accessEnded" || kind.case === "clientsForgotten") {
>>>>>>> lane/35-forget-messages
    return clients;
  }

  const { clientId, number, oldestOpenEdit } = kind.value;
  const { floor, saved } = clients.get(clientId) ?? { floor: 1, saved: new Map<number, number>() };
  expect(runRules.floors, Math.max(floor, Math.min(oldestOpenEdit, number)), oldestOpenEdit);

  return new Map(clients).set(clientId, {
    floor: oldestOpenEdit,
    saved: new Map(saved).set(number, position + 1),
    last: { position: position + 1, time },
  });
};

const follow = (read: Read, entry: Entry): Read => {
  const { kind, writers } = entry;

  if (kind.case === "accessEnded") {
    expect(runRules.access, [], writers);

    return endAccess(read, kind.value);
  }

  if (kind.case === "clientsForgotten") {
    expect(runRules.forgotten, [], writers);

    return forgetClients(read, kind.value.upTo, entry.savedAt);
  }

  return {
    ...followKind(read, entry),
    stops: noteStop(read, entry),
    ends: read.ends,
    clients: noteNumber(read, entry),
  };
};

const forgetClients = (read: Read, upTo: number, now: number): Read => {
  const clients = new Map(read.clients);
  let newest = 0;

  for (const [clientId, { last }] of read.clients) {
    if (last.position <= upTo) {
      expect(runRules.forgotten, true, last.time + 24 * 60 * 60 * 1000 < now);
      newest = Math.max(newest, last.position);
      clients.delete(clientId);
    }
  }

  expect(runRules.forgotten, upTo, newest);

  return { ...read, position: read.position + 1, clients };
};

const endAccess = (
  read: Read,
  { personId, endsRuns }: { readonly personId: string; readonly endsRuns: boolean },
): Read => {
  const position = read.position + 1;
  const runs = new Map(read.runs);

  for (const [run, notes] of read.runs) {
    if (endsRuns && notes.state === "open" && notes.author.agent?.personId === personId) {
      runs.set(run, { ...notes, state: "ended", closed: position });
    }
  }

  return { ...read, position, runs, ends: new Map(read.ends).set(personId, position) };
};

const pairOf = (agent: string, person: string | undefined): string =>
  `${Buffer.byteLength(agent)} ${agent} ${person}`;

const noteStop = ({ stops, runs, position }: Read, { kind }: Entry): Read["stops"] => {
  const isEnd = kind.case === "runEnded" && kind.value.reason === RunEnd.stopped;

  if (!isEnd && kind.case !== "undo") {
    return stops;
  }

  const { author, state } = runs.get(kind.value.run) ?? {};

  return author && state === "open"
    ? new Map(stops).set(pairOf(author.id, author.agent?.personId), position + 1)
    : stops;
};

const followKind = (read: Read, { writers, kind: entry }: Entry): Canvas => {
  const [author] = writers;

  if (
    entry.case === "unknown" ||
    entry.case === "accessEnded" ||
    entry.case === "clientsForgotten" ||
    !author
  ) {
    throw new Error("a core loaded an entry of no kind or without an author");
  }

  const position = read.position + 1;
  const run = author.agent?.run;

  if (entry.case === "runStarted") {
    expect(runRules.order, position, run);

    const started: RunNotes = {
      author,
      state: "open",
      closed: 0,
      start: position,
      before: { notes: read.notes, trees: read.trees },
      wrote: new Map(),
      hasChanged: false,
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

    return { ...read, position, runs: withState(read, entry.value.run, target, "ended", position) };
  }

  expect(runRules.order, false, target.state === "undone");
  expect(runRules.recent, true, isRecent(read, target));

  return { position, ...undo(read, entry.value, target, writers) };
};

const withState = (
  { runs }: Pick<Read, "runs">,
  run: number,
  notes: RunNotes,
  state: "ended" | "undone",
  closed: number,
): Read["runs"] => new Map(runs).set(run, { ...notes, state, closed });

const isRecent = ({ runs }: Read, { state, closed, start: number }: RunNotes): boolean =>
  state === "open" ||
  [...runs.values()].filter(
    (one) =>
      one.state !== "open" &&
      (one.closed > closed || (one.closed === closed && one.start > number)),
  ).length < 1000;

const aboveIn = (trees: Read["trees"], parentId: string): Write["above"] => {
  const tree = trees.get(parentId);

  return tree ? [{ id: parentId, point: tree.point }, ...aboveIn(trees, tree.place.parentId)] : [];
};

const write = (
  read: Read,
  author: Author,
  changes: ReadonlyArray<StoredChange>,
): Omit<Canvas, "position"> => {
  const notes = new Map(read.notes);
  const places = new Map(read.places);
  const position = read.position + 1;
  const ids: Array<string> = [];
  const own = author.agent && read.runs.get(author.agent.run);
  const wrote = new Map(own?.wrote);
  const trees = new Map(read.trees);

  const noteWrite = (id: string, kind: Write["kind"], field = ""): void => {
    const tree = trees.get(id) ?? null;
    const fields = notes.get(id) ?? new Map<string, Note>();
    const above = kind === "deleted" && tree ? aboveIn(trees, tree.place.parentId) : [];
    const note = fields.get(field) ?? null;
    wrote.set(id, { kind, field, note, tree, fields, above, before: wrote.get(id) });
  };

  for (const { kind } of changes) {
    if (kind.case === "created") {
      const { objectId, fields } = kind.value;
      ids.push(objectId);
      noteWrite(objectId, kind.case);
      const at = new Map(fields.map(({ name }) => [name, position]));
      places.set(objectId, { fields: at, gone: 0 });
      notes.set(
        objectId,
        new Map(fields.map(({ name, value }) => [name, { value, writer: author }])),
      );
      const { type, place, point } = kind.value;
      const byAuthor = { placeWriter: author, pointWriter: author };
      trees.set(objectId, {
        type,
        place,
        point,
        ...byAuthor,
        placeAt: position,
        pointAt: position,
      });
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
      noteWrite(objectId, kind.case);

      trees.set(objectId, {
        type: old.type,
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
      ids.push(objectId);
      noteWrite(objectId, kind.case, field.name);

      const { fields, gone } = places.get(objectId) ?? noPlaces;
      places.set(objectId, { fields: new Map(fields).set(field.name, position), gone });
      const note = { value: field.value, writer: author };
      notes.set(objectId, new Map(notes.get(objectId)).set(field.name, note));
    }

    if (kind.case === "deleted") {
      ids.push(kind.value.object.id);
      noteWrite(kind.value.object.id, kind.case);
      notes.delete(kind.value.object.id);
      trees.delete(kind.value.object.id);
    }
  }

  const run = author.agent?.run ?? 0;

  return {
    notes,
    places,
    trees,
    changed: noteChanged(read, ids, run),
    runs: own ? new Map(read.runs).set(run, { ...own, wrote, hasChanged: true }) : read.runs,
  };
};

interface Whole {
  readonly fields: Fields;
  readonly tree: Tree;
}

interface Wanted {
  readonly now: Whole;
  readonly isMade: boolean;
  readonly gone: Write | null;
  readonly fields: ReadonlyMap<string, Note | null>;
  readonly wroteFields: ReadonlySet<string>;
  readonly tree: Tree;
  readonly isHome: boolean;
  readonly wrotePlace: boolean;
  readonly wrotePoint: boolean;
}

const writesOf = (newest: Write | undefined): ReadonlyArray<Write> => {
  const all: Array<Write> = [];

  for (let one = newest; one; one = one.before) {
    all.push(one);
  }

  return all;
};

const wantedOf = (read: Read, id: string, target: RunNotes): Wanted | null => {
  const writes = writesOf(target.wrote.get(id));
  const isRun = (writer: Author): boolean => same(writer, target.author);
  const [newest] = writes;
  const present = read.trees.get(id);
  const gone = !present && newest?.kind === "deleted" ? newest : null;
  const tree = present ?? gone?.tree;
  const fields = present ? read.notes.get(id) : gone?.fields;

  if (!tree || !fields) {
    return null;
  }

  const isMade = writes.some(({ kind }) => kind === "created");

  const wroteFields = new Set(
    writes.flatMap(({ kind, field }) => (kind === "fieldSet" ? field : [])),
  );

  const back = new Map<string, Note | null>();

  for (const name of wroteFields) {
    const held = fields.get(name);
    const older = writes.filter(({ kind, field }) => kind === "fieldSet" && field === name);

    if (held && isRun(held.writer)) {
      const found = older.find(({ note }) => !note || !isRun(note.writer));

      if (found?.note) {
        back.set(name, found.note);
      } else if (!isMade) {
        back.set(name, null);
      }
    }
  }

  return {
    now: { fields, tree },
    ...{ isMade, gone, fields: back, wroteFields },
    ...walkBack(tree, writes, isRun),
    wrotePlace: writes.some(({ kind }) => kind === "orderSet" || kind === "moved"),
    wrotePoint: writes.some(({ kind }) => kind === "pointSet" || kind === "moved"),
  };
};

const walkBack = (
  now: Tree,
  writes: ReadonlyArray<Write>,
  isRun: (writer: Author) => boolean,
): Pick<Wanted, "tree" | "isHome"> => {
  let at = now;
  let best = now;
  let behindMove: Tree | null = null;
  let isHome = false;
  let isPlaceOver = false;
  let isPointOver = false;

  for (const { kind, tree } of writes) {
    const isPlaceOwn: boolean = !isPlaceOver && isRun(at.placeWriter);
    const isPointOwn: boolean = !isPointOver && isRun(at.pointWriter);

    if (!tree || kind === "fieldSet" || kind === "deleted") {
      continue;
    }

    if (kind === "orderSet") {
      isPlaceOver ||= !isPlaceOwn;
      const { placeWriter } = tree;
      at = isPlaceOwn ? { ...at, place: tree.place, placeWriter } : at;
    } else if (kind === "pointSet") {
      isPointOver ||= !isPointOwn;
      at = isPointOwn ? { ...at, point: tree.point, pointWriter: tree.pointWriter } : at;
    } else if (isPlaceOwn && isPointOwn) {
      at = tree;
      behindMove = tree;
    } else {
      isPlaceOver = true;
      isPointOver = true;
    }

    const place = isRun(at.placeWriter) ? null : at;
    const point = isRun(at.pointWriter) ? null : at;

    if (behindMove && (place ?? point)) {
      best = behindMove;
      behindMove = null;
      isHome = true;
    }

    if (!behindMove) {
      best = {
        ...best,
        ...(place && {
          place: { parentId: best.place.parentId, order: place.place.order },
          placeWriter: place.placeWriter,
        }),
        ...(point && { point: point.point, pointWriter: point.pointWriter }),
      };
    }
  }

  return { tree: best, isHome };
};

const placeIn = ({ place, placeWriter }: Tree) => ({
  parentId: place.parentId,
  order: place.order,
  writer: placeWriter,
});

const pointIn = ({ point, pointWriter }: Tree) => ({ x: point.x, y: point.y, writer: pointWriter });

type Line = Undo["objects"][number];

const undo = (
  read: Read,
  { run, objects, returned }: Undo,
  target: RunNotes,
  writers: ReadonlyArray<Author>,
): Omit<Canvas, "position"> => {
  const notes = new Map(read.notes);
  const places = new Map(read.places);
  const trees = new Map(read.trees);
  const position = read.position + 1;
  const [by = target.author] = writers;

  const named = (number: number): Author => {
    const writer = writers[number - 1];

    if (!writer) {
      throw new RuleBroken(runRules.mark, "a writer on the list", number);
    }

    return writer;
  };

  for (const { object } of returned) {
    const { id, fields, place, point } = object;

    const list = fields.map(
      ({ name, value, writer }) => [name, { value, writer: named(writer) }] as const,
    );

    notes.set(id, new Map(list));
    places.set(id, { fields: new Map(fields.map(({ name }) => [name, position])), gone: position });

    trees.set(id, {
      type: object.type,
      ...{ place, placeWriter: named(object.placeWriter), placeAt: position },
      ...{ point, pointWriter: named(object.pointWriter), pointAt: position },
    });
  }

  for (const { objectId: id, back, removed, place, point, ...line } of objects) {
    const tree = trees.get(id);

    if (removed || !tree) {
      notes.delete(id);
      trees.delete(id);
      continue;
    }

    const fields = new Map(notes.get(id));
    const { fields: at, gone } = places.get(id) ?? noPlaces;

    places.set(id, {
      fields: new Map([...at, ...back.map(({ name }) => [name, position] as const)]),
      gone: back.some(({ value }) => !value) ? position : gone,
    });

    for (const { name, value, writer } of back) {
      if (value) {
        fields.set(name, { value, writer: named(writer) });
      } else {
        fields.delete(name);
      }
    }

    notes.set(id, fields);

    trees.set(id, {
      ...tree,
      ...(place && { place, placeWriter: named(line.placeWriter), placeAt: position }),
      ...(point && { point, pointWriter: named(line.pointWriter), pointAt: position }),
    });
  }

  const after = { notes, trees };
  const lines = new Map(objects.map((line) => [line.objectId, line]));
  const cameBack = new Map(returned.map((one) => [one.object.id, one]));
  const ids = [...lines.keys(), ...cameBack.keys()];
  expect(
    runRules.lines,
    undefined,
    ids.find((id) => !target.wrote.has(id)),
  );

  for (const [id] of target.wrote) {
    const wanted = wantedOf(read, id, target);
    const line = lines.get(id);

    if (!wanted) {
      expect(runRules.hidden, KeptReason.deleted, line?.objectStays);
      expect(runRules.returned, false, cameBack.has(id));
      continue;
    }

    const about = { id, wanted, line, target, by, writers, after, before: read };

    if (wanted.gone) {
      checkReturned(about, cameBack.get(id));
    } else {
      expect(runRules.returned, false, cameBack.has(id));
    }

    checkObject(about);
  }

  const isUntouched = [...read.changed.keys()].every((id) => isAlone(read, id, run, target.start));
  const isHeld = objects.some((line) => reasonsOf(line).includes(KeptReason.held));

  if (isUntouched && !isHeld) {
    expect(runRules.asBefore, canvasOf(target.before), canvasOf(after));
  }

  const touched = objects.flatMap(({ objectId, back, place, point, removed }) =>
    removed || place || point || back.length > 0 ? [objectId] : [],
  );

  return {
    ...{ notes, places, trees },
    changed: noteChanged(read, [...touched, ...cameBack.keys()], 0),
    runs: withState(read, run, target, "undone", position),
  };
};

const canvasOf = ({ notes, trees }: Pick<Read, "notes" | "trees">) =>
  inOrder(notes).map(([id, fields]) => ({ id, ...treeOf(trees.get(id)), fields: listOf(fields) }));

const reasonsOf = ({ keptFields, placeStays, pointStays, objectStays }: Line) => [
  ...keptFields.map(({ reason }) => reason),
  ...[placeStays, pointStays, objectStays].filter((reason) => reason !== 0),
];

interface About {
  readonly id: string;
  readonly wanted: Wanted;
  readonly line: Line | undefined;
  readonly target: RunNotes;
  readonly by: Author;
  readonly writers: ReadonlyArray<Author>;
  readonly before: Read;
  readonly after: Pick<Read, "notes" | "trees">;
}

const levelIn = (trees: Read["trees"], id: string): number => aboveIn(trees, id).length;

const heightIn = (trees: Read["trees"], id: string): number =>
  Math.max(
    1,
    ...[...trees.keys()].map((one) => {
      const at = aboveIn(trees, one).findIndex((above) => above.id === id);

      return at + 2;
    }),
  );

const canLieIn = (trees: Read["trees"], id: string, parentId: string): boolean =>
  parentId === "" ||
  (trees.has(parentId) &&
    !aboveIn(trees, parentId).some((above) => above.id === id) &&
    levelIn(trees, parentId) + heightIn(trees, id) <= 64);

const othersIn = ({ wanted, target }: About): boolean => {
  const { tree, now, fields } = wanted;

  const all = [
    ...[tree.placeWriter, tree.pointWriter],
    ...[...now.fields].flatMap(([name, held]) => (fields.get(name) ?? held).writer),
  ];

  return all.some((writer) => !same(writer, target.author));
};

const cut = (value: number): number => Math.max(1 - 2 ** 47, Math.min(2 ** 47 - 1, value));

const checkReturned = (about: About, one: Undo["returned"][number] | undefined): void => {
  const { id, wanted, by, after } = about;
  const tree = after.trees.get(id);

  if (!one || !tree) {
    expect(
      runRules.returned,
      { isMade: true, hasOthers: false },
      {
        isMade: wanted.isMade,
        hasOthers: othersIn(about),
      },
    );

    return;
  }

  const isNeeded = [...after.trees.values()].some(({ place }) => place.parentId === id);
  expect(runRules.returned, true, !wanted.isMade || othersIn(about) || isNeeded);

  if (!one.elsewhere) {
    expect(runRules.elsewhere, false, one.clamped);

    return;
  }

  const above = wanted.gone?.above ?? [];
  const at = above.findIndex((ancestor) => ancestor.id === tree.place.parentId);
  const passed = at === -1 ? above : above.slice(0, at);
  const start = wanted.gone?.tree?.point ?? tree.point;
  const x = passed.reduce((sum, { point }) => sum + point.x, start.x);
  const y = passed.reduce((sum, { point }) => sum + point.y, start.y);
  const point = { x: cut(x), y: cut(y) };

  expect(
    runRules.elsewhere,
    { parentId: above[at]?.id ?? "", point, clamped: point.x !== x || point.y !== y, by },
    {
      parentId: tree.place.parentId,
      point: { x: tree.point.x, y: tree.point.y },
      clamped: one.clamped,
      by: tree.placeWriter,
    },
  );

  expect(runRules.elsewhere, by, tree.pointWriter);
  expect(runRules.elsewhere, true, passed.length > 0);
};

const checkObject = (about: About): void => {
  const { id, wanted, line, target, by, writers, after } = about;
  const { now, tree: wantedTree } = wanted;
  const tree = after.trees.get(id);
  const fields = after.notes.get(id);
  const isRun = (writer: Author): boolean => same(writer, target.author);

  if (!tree || !fields) {
    if (!wanted.gone) {
      const got = { isMade: wanted.isMade, hasOthers: othersIn(about), isSaid: line?.removed };
      expect(runRules.removed, { isMade: true, hasOthers: false, isSaid: true }, got);
    }

    return;
  }

  const stays = line?.objectStays ?? 0;
  const { inUse, held, blocked, changed, objectFull } = KeptReason;
  const isInUse = [...after.trees.values()].some(({ place }) => place.parentId === id);

  if (wanted.isMade) {
    expect(runRules.hidden, true, stays === inUse || stays === held);

    const properties = [
      tree.placeWriter,
      tree.pointWriter,
      ...[...fields.values()].map((one) => one.writer),
    ];

    const hasOther = properties.some((writer) => !isRun(writer));
    expect(runRules.needless, true, stays === held || isInUse || hasOther || wanted.gone !== null);
    const writer = writers[(line?.objectWriter ?? 0) - 1];

    const isRight =
      hasOther && stays === inUse ? !writer || !isRun(writer) : writer && isRun(writer);

    expect(runRules.mark, true, isRight);
  } else {
    expect(runRules.mark, 0, stays);
  }

  const isWholeHeld = stays === held;

  const checkMark = (reason: number, number: number, writer: Author, allowed: Array<number>) => {
    if (wanted.isMade) {
      expect(runRules.mark, 0, reason);

      return;
    }

    expect(runRules.hidden, true, allowed.includes(reason));
    const named = writers[number - 1];
    expect(runRules.mark, true, named ? same(named, writer) : number === 0 && reason === changed);
  };

  const kept = new Map(line?.keptFields.map((one) => [one.field, one]));
  const back = new Set(line?.back.map(({ name }) => name));

  for (const name of new Set([...now.fields.keys(), ...fields.keys(), ...kept.keys(), ...back])) {
    const old = now.fields.get(name) ?? null;
    const next = fields.get(name) ?? null;
    const earlier = wanted.fields.get(name);
    const mark = kept.get(name);
    const isBack = earlier !== undefined && !mark && !isWholeHeld;

    if (isBack && wanted.isMade && same(next, old)) {
      expect(runRules.needless, true, hasNoRoom(about, name, earlier));
      continue;
    }

    expect(
      earlier === undefined ? runRules.others : runRules.earlier,
      isBack ? earlier : old,
      next,
    );
    expect(runRules.lines, isBack && !wanted.gone, back.has(name));

    if (old && !isBack && wanted.wroteFields.has(name)) {
      const allowed = isRun(old.writer) ? [held, objectFull] : [changed];
      checkMark(mark?.reason ?? 0, mark?.writer ?? 0, old.writer, allowed);
    } else {
      expect(runRules.mark, undefined, mark?.reason);
    }

    if (mark?.reason === objectFull) {
      expect(runRules.needless, true, hasNoRoom(about, name, earlier));
    }
  }

  const isElsewhere = wanted.gone !== null && !same(tree.place.parentId, now.tree.place.parentId);
  const isHome = same([placeIn(tree), pointIn(tree)], [placeIn(wantedTree), pointIn(wantedTree)]);

  if (isElsewhere && !isHome) {
    expect(runRules.elsewhere, [by, by], [tree.placeWriter, tree.pointWriter]);
    expect(runRules.mark, [0, 0], [line?.placeStays ?? 0, line?.pointStays ?? 0]);

    return;
  }

  const halves = [
    {
      ...{ is: placeIn, writer: tree.placeWriter, was: now.tree.placeWriter },
      ...{ wrote: wanted.wrotePlace, given: line?.place !== undefined },
      ...{ reason: line?.placeStays ?? 0, number: line?.placeWriter ?? 0 },
    },
    {
      ...{ is: pointIn, writer: tree.pointWriter, was: now.tree.pointWriter },
      ...{ wrote: wanted.wrotePoint, given: line?.point !== undefined },
      ...{ reason: line?.pointStays ?? 0, number: line?.pointWriter ?? 0 },
    },
  ];

  for (const { is, writer, was, wrote, given, reason, number } of halves) {
    const [old, next, back] = [now.tree, tree, wantedTree].map((one) =>
      JSON.stringify(plainHalf(is(one))),
    );

    const isSame = old === next;
    expect(
      isRun(was) ? runRules.earlier : runRules.others,
      true,
      isSame || (isRun(was) && next === back),
    );
    expect(runRules.lines, true, wanted.gone ? !given : given || isSame);

    const couldGo = !wanted.isHome && isRun(was) && old !== back && isSame;
    expect(runRules.needless, false, couldGo && reason !== held && !isWholeHeld);

    if (isRun(writer) && wrote) {
      checkMark(reason, number, writer, [held, blocked]);
    } else if (wrote && isSame && !given && !isRun(was)) {
      checkMark(reason, number, writer, [changed]);
    } else {
      expect(runRules.mark, 0, reason);
    }
  }

  const isBlocked = line?.placeStays === blocked || line?.pointStays === blocked;

  if (wanted.isHome && isBlocked && !isHome && !wanted.gone) {
    const canGoHome = canLieIn(after.trees, id, wantedTree.place.parentId);
    expect(runRules.needless, false, canGoHome);
  }

  if (wanted.isHome && !isHome) {
    const old = [placeIn(now.tree), pointIn(now.tree)];
    expect(runRules.earlier, old, [placeIn(tree), pointIn(tree)]);
  }
};

const plainHalf = (half: ReturnType<typeof placeIn> | ReturnType<typeof pointIn>) => ({
  ...half,
  ...("order" in half && { order: [...half.order] }),
  writer: [half.writer.id, half.writer.agent?.run, half.writer.agent?.personId],
});

const largestObject = 262_144;

const hasNoRoom = (
  { id, wanted, after }: About,
  name: string,
  earlier: Note | null | undefined,
): boolean => {
  const fields = new Map(after.notes.get(id));

  if (!earlier) {
    return false;
  }

  fields.set(name, earlier);

  const size = [...fields].reduce(
    (sum, [field, { value }]) => {
      const { kind } = value;
      const text = kind.case === "text" ? textSize(kind.value) : 0;

      return sum + 256 + textSize(field) + text + (kind.case === "data" ? kind.value.length : 0);
    },
    512 + textSize(id) + textSize(wanted.now.tree.type),
  );

  return size > largestObject;
};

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

  /**
   * `taken` is how many of the edits the core decided. `confirmed` is the copy before the group. The
   * size of a run is not worked out here. So from an undo on, this knows only the least work: a group
   * can end earlier, and never later.
   */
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
    let isWhole = true;

    for (const [at, proposal] of proposals.entries()) {
      for (const id of objectsOf(read, proposal)) {
        work += unopened.get(id) ?? 0;
        unopened.delete(id);
      }

      isWhole &&= undoneBy(read, proposal.edit) === undefined;

      if (!isWhole && taken === at && at > 0) {
        return;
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

  accessEnds() {
    return inOrder(this.#read.ends).map(([personId, position]) => ({ personId, position }));
  }

  /** `isFault` says whether the core found a pass that is over. */
  checkPasses(proposals: ReadonlyArray<Proposal>, isFault: boolean): void {
    const { ends } = this.#read;

    const isOver = proposals.some(
      ({ sender: { id, agent }, passPosition }) =>
        passPosition < (ends.get(agent ? agent.personId : id) ?? 0),
    );

    expect(runRules.over, isOver, isFault);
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
        expect(runRules.allowed, true, isAllowed(read, proposal));
        expect(runRules.stopped, false, isBeforeStop(read, proposal));
        checkFrom(read, proposal);
        checkUndo(read, entry, held);
        read = after(read, [next]);
        left = left.slice(1);
        continue;
      }

      const reason = isCopy ? null : refusedNow(proposal);

      const { request } = proposal.edit;
      const asked = request?.kind.case === "undoRun" ? read.runs.get(request.kind.value.run) : null;

      if (reason === RefusalReason.notAllowed) {
        expect(runRules.forbidden, false, isAllowed(read, proposal));
      }

      if (reason === RefusalReason.startNeedsNewPass) {
        expect(runRules.allowed, true, isAllowed(read, proposal));
        expect(runRules.unstopped, true, isBeforeStop(read, proposal));
      }

      if (reason === RefusalReason.runEnded) {
        expect(runRules.open, false, isAllOpen(read, proposal));
      }

      if (reason === RefusalReason.runTooOld) {
        expect(runRules.recent, true, asked ? !isRecent(read, asked) : false);
      }

      if (reason === RefusalReason.runMissing) {
        expect(runRules.recent, true, asked === undefined);
      }

      if (reason === RefusalReason.runFull) {
        expect(runRules.roomy, true, read.runs.get(proposal.edit.run)?.hasChanged);
      }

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

const isAllowed = ({ runs }: Read, { sender, can, edit }: Proposal): boolean => {
  const { kind } = edit.request ?? {};

  if (kind?.case === "startRun") {
    const { canView: _, unknown: __, ...others } = can;

    return Object.values(others).includes(true);
  }

  if (kind?.case === "endRun") {
    const { author, state } = runs.get(kind.value.run) ?? {};
    const person = sender.agent ? sender.agent.personId : sender.id;
    const isOfOther = state === "open" && author?.agent?.personId !== person;

    return !isOfOther || can.canAdmin || can.canEdit;
  }

  return can.canEdit;
};

const isAllOpen = ({ runs }: Read, { sender, edit }: Proposal): boolean => {
  const { author, state } = runs.get(edit.run) ?? {};

  const isActing = sender.agent
    ? state === "open" &&
      author?.id === sender.id &&
      author.agent?.personId === sender.agent.personId
    : edit.run === 0;

  const kind = edit.request?.kind;

  return isActing && (kind?.case !== "endRun" || runs.get(kind.value.run)?.state === "open");
};

const isBeforeStop = ({ stops }: Read, { sender, passPosition, edit }: Proposal): boolean =>
  edit.request?.kind.case === "startRun" &&
  passPosition < (stops.get(pairOf(sender.id, sender.agent?.personId)) ?? 0);

const entryOf = (bytes: Uint8Array, { edit }: Proposal): Entry | null => {
  const entry = decodeEntry(bytes);

  return entry.ok &&
    entry.value.kind.case !== "unknown" &&
    entry.value.kind.case !== "accessEnded" &&
    entry.value.kind.case !== "clientsForgotten" &&
    entry.value.kind.value.clientId === edit.clientId &&
    entry.value.kind.value.number === edit.number
    ? entry.value
    : null;
};

const mostWork = 8_388_608;

const undoneBy = ({ runs }: Pick<Read, "runs">, { request }: Edit): RunNotes | undefined => {
  const run = request?.kind.case === "undoRun" ? runs.get(request.kind.value.run) : undefined;

  return run?.state === "undone" ? undefined : run;
};

const objectsOf = ({ runs }: Read, { edit }: Proposal): ReadonlySet<string> => {
  const named = edit.changes.flatMap(({ kind }) =>
    kind.case === "unknown" ? [] : [kind.value.objectId],
  );

  return new Set([...named, ...(undoneBy({ runs }, edit)?.wrote.keys() ?? [])]);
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

const sizeOfEntry = ({ kind }: Entry): number => {
  switch (kind.case) {
    case "edit":
      return 1024 + total(kind.value.changes.map(sizeOfChange));
    case "runStarted":
      return 1024 + bytesIn(kind.value.name);
    case "undo":
      return 0;
    case "runEnded":
    case "accessEnded":
    case "clientsForgotten":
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

  const { objects, returned } = kind.value;

  for (const line of objects) {
    const { objectId, back, place, point, removed } = line;
    const isChanged = removed || back.length > 0 || place !== undefined || point !== undefined;
    const isHeld = reasonsOf(line).includes(KeptReason.held);

    if (isStoppedAt(read, objectId, held)) {
      expect(runRules.held, false, isChanged);
    } else if (isHeld) {
      const target = read.runs.get(kind.value.run);
      const home = target && wantedOf(read, objectId, target);
      expect(
        runRules.free,
        true,
        home?.isHome === true && isInHeld(read, home.tree.place.parentId, held),
      );
    }

    if (place) {
      const isInto = isInHeld(read, place.parentId, held);
      expect(runRules.held, false, isInto);
    }
  }

  for (const { object } of returned) {
    expect(runRules.held, false, isInHeld(read, object.place.parentId, held));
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
