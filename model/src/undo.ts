import { isTooLarge, isTree, plainValue, refused, valueSize } from "./document.ts";
import type { Cover, Document, Held, HeldObject, RefusedChange } from "./document.ts";
import { farthest, KeptReason, maxLevels, RefusalReason } from "./messages.ts";
import type { Author, Place, Point, Returned, Undo, UndoneObject, Value } from "./messages.ts";
import { amount, isAboveLimit, onlyWritten } from "./runs.ts";
import type { DeletedObject, Records, Run, Size, Wrote } from "./runs.ts";
import { byBytes, same, textSize } from "./values.ts";
import { packObject, plainAuthor, sameAuthor, Writers } from "./writers.ts";

interface Mark {
  readonly reason: KeptReason;
  readonly writer: Author | null;
}

interface FieldBack {
  readonly name: string;
  readonly value?: Value;
  readonly writer: Author | null;
}

interface Line {
  readonly id: string;
  place?: { readonly place: Place; readonly writer: Author };
  point?: { readonly point: Point; readonly writer: Author };
  placeStays?: Mark;
  pointStays?: Mark;
  objectStays?: Mark;
  back: ReadonlyArray<FieldBack>;
  kept: Array<{ readonly name: string } & Mark>;
  removed: boolean;
}

interface Placing {
  readonly place: Place;
  readonly placeWriter: Author;
  readonly point: Point;
  readonly pointWriter: Author;
}

interface Waiting {
  readonly id: string;
  readonly home: Placing;
  readonly movedAt: number;
  readonly movedChange: number;
  readonly deleted: DeletedObject | null;
  readonly hasMoved: boolean;
}

interface Draft {
  readonly objects: Map<string, HeldObject>;
  readonly children: Map<string, Set<string>>;
}

export interface Undone {
  readonly tag: "changed";
  readonly document: Document;
  readonly objects: ReadonlyArray<UndoneObject>;
  readonly returned: ReadonlyArray<Returned>;
  readonly writers: ReadonlyArray<Author>;
}

interface Asked {
  readonly by: Author;
  readonly position: number;
  readonly cover: Cover;
}

const newest = (a: Waiting, b: Waiting): number =>
  b.movedAt - a.movedAt || b.movedChange - a.movedChange;

/** Section 5a, steps 1 to 4 of an undo. */
export const undoRun = (
  document: Document,
  { runs, forgottenRun }: Records,
  number: number,
  asked: Asked,
): Undone | RefusedChange => {
  const run = runs.get(number);

  if (!run) {
    return refused(number <= forgottenRun ? RefusalReason.runTooOld : RefusalReason.runMissing);
  }

  return run.wrote
    ? new Undoing(document, run, run.wrote, asked).done()
    : refused(RefusalReason.runTooOld);
};

class Undoing {
  readonly #before: Document;
  readonly #run: Author;
  readonly #wrote: ReadonlyMap<string, Wrote>;
  readonly #asked: Asked;
  readonly #draft: Draft;
  readonly #lines = new Map<string, Line>();
  readonly #coming = new Map<string, HeldObject>();
  readonly #marks = new Map<string, { readonly elsewhere: boolean; readonly clamped: boolean }>();
  readonly #free = new Set<string>();
  #waiting: Array<Waiting> = [];

  constructor(document: Document, run: Run, wrote: ReadonlyMap<string, Wrote>, asked: Asked) {
    this.#before = document;
    this.#run = run.author;
    this.#wrote = wrote;
    this.#asked = asked;
    this.#draft = { objects: new Map(document.objects), children: new Map() };

    for (const [id, { place }] of document.objects) {
      this.#childrenOf(place.parentId).add(id);
    }
  }

  done(): Undone {
    for (const [id, wrote] of [...this.#wrote].toSorted(([a], [b]) => byBytes(a, b))) {
      this.#takeObject(id, wrote);
    }

    this.#dropUnwanted();
    this.#putBack();
    this.#markWaiting();
    this.#markMade();

    return this.#pack();
  }

  #childrenOf(id: string): Set<string> {
    const children = this.#draft.children.get(id) ?? new Set();
    this.#draft.children.set(id, children);

    return children;
  }

  #line(id: string): Line {
    const line = this.#lines.get(id) ?? { id, back: [], kept: [], removed: false };
    this.#lines.set(id, line);

    return line;
  }

  #mark(reason: KeptReason, writer: Author = this.#run): Mark {
    return { reason, writer };
  }

  #takeObject(id: string, wrote: Wrote): void {
    const { deleted, made } = wrote;
    const object = deleted ? this.#asItWas(deleted) : this.#before.objects.get(id);

    if (!object) {
      this.#line(id).objectStays = { reason: KeptReason.deleted, writer: null };

      return;
    }

    const isCovered = !deleted && this.#asked.cover.isCovered(id);

    if (isCovered && made) {
      this.#line(id).objectStays = this.#mark(KeptReason.held);

      return;
    }

    const next = this.#takePlace(
      id,
      wrote,
      this.#takeFields(id, wrote, object, isCovered),
      isCovered,
    );

    const { placeWriter, pointWriter } = this.#waiting.find((one) => one.id === id)?.home ?? next;
    const all = [placeWriter, pointWriter, ...[...next.fields.values()].map(writerOf)];
    const isFree = made && all.every((writer) => this.#isOwn(writer));

    if (deleted) {
      this.#coming.set(id, next);
    } else {
      this.#draft.objects.set(id, next);
    }

    if (isFree) {
      this.#free.add(id);
    }
  }

  #asItWas({ object }: DeletedObject): HeldObject {
    const { position: at } = this.#asked;
    const { type, place, placeWriter, point, pointWriter } = object;

    return {
      ...{ type, place, placeWriter, placeAt: at, point, pointWriter, pointAt: at, goneAt: at },
      fields: new Map(
        object.fields.map(({ name, value, writer }) => [name, { value, writer, at }]),
      ),
    };
  }

  #isOwn(writer: Author): boolean {
    return sameAuthor(writer, this.#run);
  }

  #takeFields(id: string, wrote: Wrote, object: HeldObject, isCovered: boolean): HeldObject {
    const { made, deleted } = wrote;
    const { position: at } = this.#asked;

    const names = [...wrote.fields.keys()]
      .filter((name) => object.fields.has(name))
      .toSorted(byBytes);

    const fields = new Map(object.fields);
    const back = new Map<string, FieldBack>();
    const marks = new Map<string, Mark>();

    const grows = (name: string): boolean => {
      const earlier = wrote.fields.get(name) ?? null;

      return earlier !== null && valueSize(earlier.value) > valueSize(valueIn(object, name));
    };

    const inOrder = [...names.filter((name) => !grows(name)), ...names.filter(grows)];

    for (const name of inOrder) {
      const held = object.fields.get(name);

      if (!held) {
        continue;
      }

      const earlier = wrote.fields.get(name) ?? null;

      if (!this.#isOwn(held.writer)) {
        marks.set(name, this.#mark(KeptReason.changed, held.writer));
        continue;
      }

      if (isCovered) {
        marks.set(name, this.#mark(KeptReason.held));
        continue;
      }

      if (!earlier) {
        fields.delete(name);
        back.set(name, { name, writer: null });
        continue;
      }

      const tried = (): ReadonlyMap<string, Held> => new Map(fields).set(name, { ...earlier, at });

      if (grows(name) && isAbove(id, object.type, tried())) {
        marks.set(name, this.#mark(KeptReason.objectFull));
        continue;
      }

      fields.set(name, { ...earlier, at });
      back.set(name, { name, value: earlier.value, writer: earlier.writer });
    }

    if (!deleted && back.size > 0) {
      this.#line(id).back = names.flatMap((name) => back.get(name) ?? []);
    }

    if (!made && marks.size > 0) {
      const kept = names.flatMap((name) => {
        const mark = marks.get(name);

        return mark ? [{ name, ...mark }] : [];
      });

      this.#line(id).kept.push(...kept);
    }

    const isGone = [...back.values()].some(({ value }) => !value);

    return { ...object, fields, goneAt: isGone ? at : object.goneAt };
  }

  #sayHome(id: string, { place, placeWriter, point, pointWriter }: Placing): void {
    this.#line(id).place = { place, writer: placeWriter };
    this.#line(id).point = { point, writer: pointWriter };
    this.#markOwn(id, { placeWriter, pointWriter });
  }

  #markOwn(id: string, writers: Pick<Placing, "placeWriter" | "pointWriter">): void {
    if (this.#wrote.get(id)?.made) {
      return;
    }

    if (this.#isOwn(writers.placeWriter)) {
      this.#line(id).placeStays = this.#mark(KeptReason.blocked);
    }

    if (this.#isOwn(writers.pointWriter)) {
      this.#line(id).pointStays = this.#mark(KeptReason.blocked);
    }
  }

  #takePlace(id: string, wrote: Wrote, object: HeldObject, isCovered: boolean): HeldObject {
    const { home, order, point, deleted, made } = wrote;
    const { position: at } = this.#asked;
    const isPlaceOwn = this.#isOwn(object.placeWriter);
    const isPointOwn = this.#isOwn(object.pointWriter);
    const next = { ...object };

    if (home && isPlaceOwn && isPointOwn) {
      if (isCovered) {
        this.#line(id).placeStays = this.#mark(KeptReason.held);
        this.#line(id).pointStays = this.#mark(KeptReason.held);

        return object;
      }

      if (!deleted && home.place.parentId === object.place.parentId) {
        this.#sayHome(id, home);
        const { place, placeWriter, pointWriter } = home;

        return {
          ...{ ...object, place, placeWriter, placeAt: at },
          ...{ point: home.point, pointWriter, pointAt: at },
        };
      }

      const moved = deleted
        ? { movedAt: deleted.at, movedChange: deleted.change }
        : { movedAt: home.movedAt, movedChange: home.movedChange };

      this.#waiting.push({ id, home, ...moved, deleted, hasMoved: true });

      return object;
    }

    const stays = (isOwn: boolean, writer: Author): Mark => {
      if (!isOwn) {
        return this.#mark(KeptReason.changed, writer);
      }

      return this.#mark(isCovered ? KeptReason.held : KeptReason.blocked);
    };

    if (isPlaceOwn && !isCovered && order && order !== onlyWritten) {
      next.place = { parentId: object.place.parentId, order: order.order };
      next.placeWriter = order.writer;
      next.placeAt = at;

      if (!deleted) {
        this.#line(id).place = { place: next.place, writer: order.writer };
      }
    } else if ((home || order) && !made) {
      this.#line(id).placeStays = stays(isPlaceOwn, object.placeWriter);
    }

    if (isPointOwn && !isCovered && point && point !== onlyWritten) {
      next.point = point.point;
      next.pointWriter = point.writer;
      next.pointAt = at;

      if (!deleted) {
        this.#line(id).point = { point: next.point, writer: point.writer };
      }
    } else if ((home || point) && !made) {
      this.#line(id).pointStays = stays(isPointOwn, object.pointWriter);
    }

    if (deleted) {
      const moved = { movedAt: deleted.at, movedChange: deleted.change };
      this.#waiting.push({ id, home: next, ...moved, deleted, hasMoved: false });
    }

    return next;
  }

  #dropUnwanted(): void {
    const isSpare = ({ id, deleted }: Waiting): boolean => deleted !== null && this.#free.has(id);
    const spare = new Map(this.#waiting.filter(isSpare).map((one) => [one.id, one]));
    const wanted = this.#waiting.filter((one) => !isSpare(one));

    for (const { home } of wanted) {
      const parent = spare.get(home.place.parentId);

      if (parent) {
        spare.delete(parent.id);
        wanted.push(parent);
      }
    }

    this.#waiting = wanted.toSorted(newest);

    for (const id of spare.keys()) {
      this.#coming.delete(id);
      this.#free.delete(id);
    }
  }

  #levelOf(id: string): number {
    const object = this.#draft.objects.get(id);

    return object ? 1 + this.#levelOf(object.place.parentId) : 0;
  }

  #heightOf(id: string): number {
    return 1 + Math.max(0, ...[...this.#childrenOf(id)].map((child) => this.#heightOf(child)));
  }

  #isWithin(id: string, around: string): boolean {
    const object = this.#draft.objects.get(id);

    return id === around || (object !== undefined && this.#isWithin(object.place.parentId, around));
  }

  #isParentOpen(id: string): boolean {
    return id === "" || (this.#draft.objects.has(id) && !this.#asked.cover.isInside(id));
  }

  #fits({ id, home }: Waiting): boolean {
    const { parentId } = home.place;

    return (
      this.#isParentOpen(parentId) &&
      !this.#isWithin(parentId, id) &&
      this.#levelOf(parentId) + this.#heightOf(id) <= maxLevels.canvasObject
    );
  }

  #putBack(): void {
    let isMoving = true;

    while (isMoving) {
      isMoving = this.#remove(false) || this.#moveHome() || this.#bringBack() || this.#remove(true);
    }
  }

  #remove(alsoWanted: boolean): boolean {
    const wanted = new Set(this.#waiting.map(({ home }) => home.place.parentId));

    for (const id of this.#free) {
      const object = this.#draft.objects.get(id);

      if (object && this.#childrenOf(id).size === 0 && (alsoWanted || !wanted.has(id))) {
        this.#draft.objects.delete(id);
        this.#childrenOf(object.place.parentId).delete(id);
        this.#free.delete(id);

        if (this.#before.objects.has(id)) {
          this.#lines.set(id, { id, back: [], kept: [], removed: true });
        } else {
          this.#coming.delete(id);
          this.#marks.delete(id);
        }

        return true;
      }
    }

    return false;
  }

  #put(one: Waiting, { place, placeWriter, point, pointWriter }: Placing): void {
    const { id } = one;
    const { position: at } = this.#asked;
    const object = this.#draft.objects.get(id);
    const old = object ?? this.#coming.get(id) ?? never(`nobody has ${id}`);
    const placed = { place, placeWriter, placeAt: at, point, pointWriter, pointAt: at };

    if (object) {
      this.#childrenOf(object.place.parentId).delete(id);
    }

    this.#draft.objects.set(id, { ...old, ...placed });
    this.#childrenOf(place.parentId).add(id);
    this.#waiting = this.#waiting.filter((other) => other !== one);
  }

  #moveHome(): boolean {
    const one = this.#waiting.find((waiting) => this.#fits(waiting));

    if (!one) {
      return false;
    }

    this.#put(one, one.home);

    if (one.deleted) {
      this.#marks.set(one.id, { elsewhere: false, clamped: false });
    } else {
      this.#sayHome(one.id, one.home);
    }

    this.#markOwn(one.id, one.home);

    return true;
  }

  #bringBack(): boolean {
    const gone = this.#waiting.filter(({ deleted }) => deleted);
    const ids = new Set(gone.map(({ id }) => id));

    const [first] = gone
      .filter(({ home }) => !ids.has(home.place.parentId))
      .toSorted((a, b) => byKeyAtDelete(a, b));

    const one = first ?? gone[0];

    if (!one?.deleted) {
      return false;
    }

    const { object, ancestors } = one.deleted;
    let { x, y } = object.point;
    let parentId = "";

    for (const { id, point } of ancestors) {
      if (this.#isParentOpen(id) && this.#levelOf(id) < maxLevels.canvasObject) {
        parentId = id;
        break;
      }

      x += point.x;
      y += point.y;
    }

    if (parentId === object.place.parentId) {
      this.#put(one, object);
      this.#marks.set(one.id, { elsewhere: false, clamped: false });

      if (one.hasMoved && !this.#wrote.get(one.id)?.made) {
        this.#line(one.id).placeStays = this.#mark(KeptReason.blocked);
        this.#line(one.id).pointStays = this.#mark(KeptReason.blocked);
      }

      return true;
    }

    const point = { x: cutAt(x), y: cutAt(y) };
    const { by } = this.#asked;
    const place = { parentId, order: this.#endKey(parentId) };
    this.#put(one, { place, placeWriter: by, point, pointWriter: by });
    this.#marks.set(one.id, { elsewhere: true, clamped: point.x !== x || point.y !== y });
    const line = this.#lines.get(one.id);

    if (line) {
      delete line.placeStays;
      delete line.pointStays;
    }

    return true;
  }

  #endKey(parentId: string): Uint8Array {
    const keys = [...this.#childrenOf(parentId)]
      .map((id) => this.#draft.objects.get(id)?.place.order ?? never(`no ${id}`))
      .toSorted((a, b) => Buffer.compare(a, b));

    const last = keys.at(-1) ?? Uint8Array.of(128);
    const first = Buffer.alloc(4);
    Buffer.from(last).copy(first, 0, 0, 4);
    const number = first.readUInt32BE();

    if (number === 2 ** 32 - 1) {
      return Uint8Array.from(first);
    }

    const next = number + 1;
    first.writeUInt32BE(next % 256 === 0 ? next + 1 : next);

    return Uint8Array.from(first);
  }

  #markWaiting(): void {
    for (const { id, home } of this.#waiting) {
      if (this.#wrote.get(id)?.made) {
        continue;
      }

      const { parentId } = home.place;
      const isShut = this.#draft.objects.has(parentId) && !this.#isParentOpen(parentId);
      const mark = this.#mark(isShut ? KeptReason.held : KeptReason.blocked);
      this.#line(id).placeStays = mark;
      this.#line(id).pointStays = mark;
    }
  }

  #markMade(): void {
    for (const [id, { made }] of this.#wrote) {
      const object = this.#draft.objects.get(id);

      if (made && object && !this.#lines.get(id)?.objectStays) {
        this.#line(id).objectStays = this.#mark(KeptReason.inUse, this.#newestOther(id, object));
      }
    }
  }

  #newestOther(id: string, after: HeldObject): Author {
    const old = this.#before.objects.get(id);

    if (old) {
      const [last] = propertiesOf(old)
        .filter(({ writer }) => !this.#isOwn(writer))
        .toSorted((a, b) => b.at - a.at);

      if (last) {
        return last.writer;
      }
    }

    return propertiesOf(after).find(({ writer }) => !this.#isOwn(writer))?.writer ?? this.#run;
  }

  #pack(): Undone {
    const { objects } = this.#draft;
    const { position, by } = this.#asked;

    const lines = [...this.#lines.values()]
      .filter(hasSomething)
      .toSorted((a, b) => byBytes(a.id, b.id));

    const returned = [...this.#marks]
      .toSorted(([a], [b]) => byBytes(a, b))
      .map(([id, marks]) => ({
        ...marks,
        object: nameHeld(id, objects.get(id) ?? never(`${id} did not come back`)),
      }));

    const deleted = new Set(this.#before.deleted);
    this.#before.objects.forEach((_, id) => objects.has(id) || deleted.add(id));
    returned.forEach(({ object }) => deleted.delete(object.id));

    for (const { object } of returned) {
      const held = objects.get(object.id) ?? never(object.id);
      objects.set(object.id, { ...held, ...allAt(held, position) });
    }

    const packed = packLines(lines, returned, { by, run: this.#run });

    return { tag: "changed", document: { objects, deleted }, ...packed };
  }
}

const writerOf = ({ writer }: Held): Author => writer;

const valueIn = ({ fields }: HeldObject, name: string): Value =>
  fields.get(name)?.value ?? never(`no field ${name}`);

const never = (what: string): never => {
  throw new Error(`the model lost something: ${what}`);
};

const cutAt = (distance: number): number => Math.max(-farthest, Math.min(farthest, distance));

const byKeyAtDelete = (a: Waiting, b: Waiting): number => {
  const [one, other] = [a, b].map(({ deleted }) => deleted?.object.place.order ?? new Uint8Array());

  return (one && other ? Buffer.compare(one, other) : 0) || byBytes(a.id, b.id);
};

const isAbove = (id: string, type: string, fields: ReadonlyMap<string, Held>): boolean =>
  isTooLarge({ id, type, fields: [...fields].map(([name, { value }]) => ({ name, value })) });

const allAt = (object: HeldObject, at: number): HeldObject => ({
  ...{ ...object, placeAt: at, pointAt: at, goneAt: at },
  fields: new Map([...object.fields].map(([name, held]) => [name, { ...held, at }])),
});

const propertiesOf = (object: HeldObject): ReadonlyArray<Pick<Held, "writer" | "at">> => [
  { writer: object.placeWriter, at: object.placeAt },
  { writer: object.pointWriter, at: object.pointAt },
  ...[...object.fields].toSorted(([a], [b]) => byBytes(a, b)).map(([, held]) => held),
];

const nameHeld = (id: string, object: HeldObject) => {
  const { type, place, placeWriter, point, pointWriter, fields } = object;

  return {
    ...{ id, type, place, placeWriter, point, pointWriter },
    fields: [...fields]
      .toSorted(([a], [b]) => byBytes(a, b))
      .map(([name, { value, writer }]) => ({ name, value, writer })),
  };
};

const hasSomething = (line: Line): boolean =>
  line.removed ||
  line.back.length > 0 ||
  line.kept.length > 0 ||
  [line.place, line.point, line.placeStays, line.pointStays, line.objectStays].some(Boolean);

type NamedReturned = {
  readonly object: ReturnType<typeof nameHeld>;
  readonly elsewhere: boolean;
  readonly clamped: boolean;
};

const marksOf = (line: Line): ReadonlyArray<Mark> => [
  ...(line.placeStays ? [line.placeStays] : []),
  ...(line.pointStays ? [line.pointStays] : []),
  ...line.kept,
  ...(line.objectStays ? [line.objectStays] : []),
];

const packLines = (
  lines: ReadonlyArray<Line>,
  returned: ReadonlyArray<NamedReturned>,
  { by, run }: { readonly by: Author; readonly run: Author },
): Pick<Undone, "objects" | "returned" | "writers"> => {
  const named = new Writers();
  named.numberOf(by);

  for (const { place, point, back } of lines) {
    [place, point, ...back].forEach((one) => one?.writer && named.numberOf(one.writer));
  }

  for (const { object } of returned) {
    [object.placeWriter, object.pointWriter].forEach((writer) => named.numberOf(writer));
    object.fields.forEach(({ writer }) => named.numberOf(writer));
  }

  const marks = lines.flatMap(marksOf);
  marks.forEach(({ writer }) => writer && sameAuthor(writer, run) && named.numberOf(writer));
  const plain = numbered(lines, returned, () => 1);
  const rest = sizeOfUndo({ ...plain, writers: 0 });
  const without = new Set<string>();

  for (const { writer } of marks) {
    const count = named.list.length;

    if (!writer || named.has(writer)) {
      continue;
    }

    const size = {
      bytes: rest.bytes + (count + 1) * amount.writer,
      items: rest.items + count + 1,
    };

    if (isAboveLimit(size)) {
      without.add(JSON.stringify(plainAuthor(writer)));
    } else {
      named.numberOf(writer);
    }
  }

  const writers = new Writers();
  writers.numberOf(by);

  const numberOf = (writer: Author): number =>
    without.has(JSON.stringify(plainAuthor(writer))) ? 0 : writers.numberOf(writer);

  return { ...numbered(lines, returned, numberOf, writers), writers: writers.list };
};

const numbered = (
  lines: ReadonlyArray<Line>,
  returned: ReadonlyArray<NamedReturned>,
  numberOf: (writer: Author) => number,
  writers = new Writers(),
): Pick<Undo, "objects" | "returned"> => {
  const markOf = (mark: Mark | undefined) => ({
    reason: mark?.reason ?? KeptReason.unspecified,
    writer: mark?.writer ? numberOf(mark.writer) : 0,
  });

  const objects = lines.map((line): UndoneObject => {
    const placeWriter = line.place ? numberOf(line.place.writer) : markOf(line.placeStays).writer;
    const pointWriter = line.point ? numberOf(line.point.writer) : markOf(line.pointStays).writer;

    const back = line.back.map(({ name, value, writer }) => ({
      name,
      ...(value && { value }),
      writer: writer ? numberOf(writer) : 0,
    }));

    const keptFields = line.kept.map(({ name, ...mark }) => ({ field: name, ...markOf(mark) }));
    const object = markOf(line.objectStays);

    return {
      objectId: line.id,
      ...{ back, keptFields },
      ...(line.place && { place: line.place.place }),
      ...{ placeStays: markOf(line.placeStays).reason, placeWriter },
      ...(line.point && { point: line.point.point }),
      ...{ pointStays: markOf(line.pointStays).reason, pointWriter },
      ...{ objectStays: object.reason, objectWriter: object.writer, removed: line.removed },
    };
  });

  return {
    objects,
    returned: returned.map(({ object, ...marks }) => ({
      object: packObject(object, writers),
      ...marks,
    })),
  };
};

const placeSize = ({ parentId, order }: Place): number => textSize(parentId) + order.length;

/** The table in section 6 of SPEC.md. */
export const sizeOfUndo = ({
  objects,
  returned,
  writers,
}: Pick<Undo, "objects" | "returned"> & { readonly writers: number }): Size => {
  let bytes = amount.undo + amount.writer * writers;
  let items = writers;

  for (const { objectId, back, keptFields, ...line } of objects) {
    bytes += amount.line + textSize(objectId);
    items += 1 + back.length + keptFields.length;
    bytes += line.place ? amount.place + placeSize(line.place) : 0;
    bytes += line.point ? amount.half : 0;
    bytes += line.placeStays === 0 ? 0 : amount.half;
    bytes += line.pointStays === 0 ? 0 : amount.half;

    for (const { name, value } of back) {
      bytes += amount.field + textSize(name) + (value ? valueSize(value) : 0);
    }

    for (const { field } of keptFields) {
      bytes += amount.field + textSize(field);
    }
  }

  for (const { object } of returned) {
    const { id, type, place, fields } = object;
    bytes += amount.returned + textSize(id) + textSize(type) + placeSize(place);
    items += 1 + fields.length;

    for (const { name, value } of fields) {
      bytes += amount.field + textSize(name) + valueSize(value);
    }
  }

  return { bytes, items };
};

const isInOrder = (names: ReadonlyArray<string>): boolean =>
  names.every((name, at) => at === 0 || byBytes(names[at - 1] ?? "", name) < 0);

const propertyReasons: ReadonlySet<number> = new Set([
  KeptReason.changed,
  KeptReason.held,
  KeptReason.blocked,
]);

const fieldReasons: ReadonlySet<number> = new Set([
  KeptReason.changed,
  KeptReason.held,
  KeptReason.objectFull,
]);

const isOfFormat5 = ({ objects, returned }: Undo, wrote: ReadonlyMap<string, Wrote>): boolean => {
  const { changed, held, deleted } = KeptReason;

  return (
    returned.length === 0 &&
    [...wrote.values()].every(
      ({ made, home, order, point, deleted: gone }) =>
        !made && home === null && order === null && point === null && gone === null,
    ) &&
    objects.every(
      ({ place, point, placeStays, pointStays, objectStays, removed, keptFields }) =>
        !place &&
        !point &&
        placeStays === 0 &&
        pointStays === 0 &&
        !removed &&
        (objectStays === 0 || objectStays === deleted) &&
        keptFields.every(
          ({ reason, writer }) => (reason === changed || reason === held) && writer !== 0,
        ),
    )
  );
};

/** Does what the lines of a stored undo say, or gives null when they do not fit. Section 6. */
export const applyUndo = (
  document: Document,
  undo: Undo,
  list: ReadonlyArray<Author>,
  {
    run,
    wrote,
    position: at,
  }: {
    readonly run: Author;
    readonly wrote: ReadonlyMap<string, Wrote>;
    readonly position: number;
  },
): Document | null => {
  const [author] = list;
  const { objects: lines, returned } = undo;
  const ids = returned.map(({ object }) => object.id);

  if (!author || !isInOrder(lines.map(({ objectId }) => objectId)) || !isInOrder(ids)) {
    return null;
  }

  const size = sizeOfUndo({ ...undo, writers: list.length });

  if (isAboveLimit(size)) {
    return null;
  }

  const hasRoom = !isAboveLimit({ bytes: size.bytes + amount.writer, items: size.items + 1 });
  const used = new Writers();
  used.numberOf(author);
  const objects = new Map(document.objects);
  const deleted = new Set(document.deleted);
  const cameBack = new Set(ids);
  let isRight = true;

  const check = (is: boolean): void => {
    isRight &&= is;
  };

  const named = (number: number): Author => {
    const writer = list[number - 1];
    check(writer !== undefined);

    return writer ? plainAuthor(writer) : author;
  };

  const isRun = (writer: Author): boolean => sameAuthor(writer, run);
  const isNumber = (writer: Author): boolean => writer.agent?.run === run.agent?.run;
  let byAuthor = true;
  let byNumber = isOfFormat5(undo, wrote);

  const belongs = (writer: Author, expected: boolean): void => {
    byAuthor &&= isRun(writer) === expected;
    byNumber &&= isNumber(writer) === expected;
    check(byAuthor || byNumber);
  };

  for (const { object } of returned) {
    const { id, type, place, point, fields } = object;
    check(wrote.get(id)?.deleted !== null && wrote.has(id));
    check(deleted.delete(id) && !isTooLarge(object) && isInOrder(fields.map(({ name }) => name)));

    const held = fields.map(({ name, value, writer }) => {
      const one = { value: plainValue(value), writer: named(writer), at };

      return [name, one] as const;
    });

    objects.set(id, {
      ...{ type, place: { parentId: place.parentId, order: place.order }, placeAt: at },
      ...{ point: { x: point.x, y: point.y }, pointAt: at, goneAt: at },
      ...{ placeWriter: named(object.placeWriter), pointWriter: named(object.pointWriter) },
      fields: new Map(held),
    });
  }

  for (const line of lines) {
    const { objectId, back, keptFields, removed, objectStays, objectWriter } = line;
    const isBack = back.length > 0 || Boolean(line.place) || Boolean(line.point);
    const isMarked = keptFields.length > 0 || line.placeStays !== 0 || line.pointStays !== 0;
    const isAlone = !isBack && !isMarked;

    if (objectStays === KeptReason.deleted) {
      check(isAlone && !removed && objectWriter === 0 && document.deleted.has(objectId));
      check(!cameBack.has(objectId) && line.placeWriter === 0 && line.pointWriter === 0);
      continue;
    }

    const object = objects.get(objectId);

    if (!object) {
      return null;
    }

    const writers = propertiesOf(object).map(({ writer }) => writer);

    if (removed) {
      check(isAlone && objectStays === 0 && objectWriter === 0 && !cameBack.has(objectId));
      check(line.placeWriter === 0 && line.pointWriter === 0 && writers.every(isRun));
      objects.delete(objectId);
      deleted.add(objectId);
      continue;
    }

    check(isBack || isMarked || objectStays !== 0);
    check(!(isBack && cameBack.has(objectId)) && !(isMarked && objectStays !== 0));

    const next = { ...object, fields: new Map(object.fields) };

    const half = (
      isGiven: boolean,
      reason: number,
      number: number,
      writer: Author,
    ): Author | null => {
      if (isGiven) {
        const given = named(number);
        check(isRun(writer) && (reason === 0 || (reason === KeptReason.blocked && isRun(given))));
        used.numberOf(given);

        return given;
      }

      if (reason === 0) {
        check(number === 0);
      } else {
        check(propertyReasons.has(reason));
        mark(reason, number, writer);
      }

      return null;
    };

    const mark = (reason: number, number: number, writer: Author): void => {
      const isChanged = reason === KeptReason.changed;
      belongs(writer, !isChanged);

      if (number === 0) {
        check(isChanged && !hasRoom && !list.some((one) => sameAuthor(one, writer)));
      } else {
        check(sameAuthor(named(number), writer));
        used.numberOf(named(number));
      }
    };

    const { place, point } = line;

    const placeWriter = half(
      place !== undefined,
      line.placeStays,
      line.placeWriter,
      object.placeWriter,
    );

    const pointWriter = half(
      point !== undefined,
      line.pointStays,
      line.pointWriter,
      object.pointWriter,
    );

    if (place && placeWriter) {
      next.place = { parentId: place.parentId, order: place.order };
      next.placeWriter = placeWriter;
      next.placeAt = at;
    }

    if (point && pointWriter) {
      next.point = { x: point.x, y: point.y };
      next.pointWriter = pointWriter;
      next.pointAt = at;
    }

    for (const { name, value, writer } of back) {
      const held = object.fields.get(name);
      check(held !== undefined && (value === undefined) === (writer === 0));

      if (held) {
        belongs(held.writer, true);
      }

      if (value) {
        const given = named(writer);
        byNumber &&= !isNumber(given);
        check(byAuthor || byNumber);
        used.numberOf(given);
        next.fields.set(name, { value: plainValue(value), writer: given, at });
      } else {
        next.fields.delete(name);
        next.goneAt = at;
      }
    }

    for (const { field, reason, writer } of keptFields) {
      const held = object.fields.get(field);
      check(held !== undefined && fieldReasons.has(reason));

      if (held) {
        mark(reason, writer, held.writer);
      }
    }

    const names = [back.map(({ name }) => name), keptFields.map(({ field }) => field)];
    check(names.every(isInOrder) && new Set(names.flat()).size === names.flat().length);

    const isHeld = objectStays === KeptReason.held;
    check(objectStays === 0 || isHeld || objectStays === KeptReason.inUse);

    if (objectStays !== 0 && objectWriter !== 0) {
      const writer = named(objectWriter);
      used.numberOf(writer);
      check(
        isHeld ? isRun(writer) : propertiesOf(next).some((one) => sameAuthor(one.writer, writer)),
      );
    } else {
      check(objectWriter === 0 && (objectStays === 0 || (!isHeld && !hasRoom)));
    }

    check(!isAbove(objectId, next.type, next.fields));
    objects.set(objectId, next);
  }

  for (const { object } of returned) {
    [...object.fields.map(({ writer }) => writer), object.placeWriter, object.pointWriter].forEach(
      (writer) => used.numberOf(named(writer)),
    );
  }

  const isWhole = isTree([...objects].map(([id, { place }]) => ({ id, place })));

  return isRight && isWhole && same(used.list, list.map(plainAuthor)) ? { objects, deleted } : null;
};
