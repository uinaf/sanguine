type Bytes = Uint8Array;

type WriterNumber = (writer: Bytes) => number;

type Part = (place: WriterNumber) => Bytes;

type Kind = { readonly field: number; readonly before: Part; readonly after: Part };

export type Log = {
  readonly entries: ReadonlyArray<Bytes>;
  readonly run: number;
  /** The position of the undo. */
  readonly undoneAt: number;
  /** The edit that asked for it. */
  readonly asked: { readonly name: string; readonly by: string };
  /** Whether the record of the run has gone after 1,000 later closings. */
  readonly tooOld: boolean;
  /** Each card, with who wrote its place, its point and its fields. */
  readonly canvas: Readonly<Record<string, Readonly<Record<string, string>>>>;
};

export const long = "x".repeat(59_000);

const none = new Uint8Array();
const nothing: Part = () => none;
const join = (...parts: ReadonlyArray<Bytes>): Bytes => Buffer.concat(parts);

function varint(value: number): Bytes {
  const bytes: Array<number> = [];
  let left = value;

  while (left >= 128) {
    bytes.push((left % 128) + 128);
    left = Math.floor(left / 128);
  }

  return Uint8Array.from([...bytes, left]);
}

const count = (field: number, value: number): Bytes =>
  value === 0 ? none : join(varint(field * 8), varint(value));

const bytes = (field: number, content: Bytes): Bytes =>
  join(varint(field * 8 + 2), varint(content.length), content);

const text = (field: number, content: string): Bytes => bytes(field, Buffer.from(content));

const wholeValue = (value: number): Bytes => join(varint(3 * 8), varint(value * 2));
const textValue = (content: string): Bytes => text(4, content);

const person = (id: string): Bytes => text(1, id);

const agent = (id: string, run: number, personId: string): Bytes =>
  join(text(1, id), bytes(2, join(count(1, run), text(2, personId))));

const fieldOf = (name: string, value: Bytes): Bytes => join(text(1, name), bytes(2, value));

const created =
  (id: string, fields: Readonly<Record<string, Bytes>>): Part =>
  () =>
    bytes(
      1,
      join(
        text(1, id),
        text(2, "card"),
        ...Object.entries(fields).map(([name, value]) => bytes(3, fieldOf(name, value))),
        bytes(4, bytes(2, Uint8Array.of(0x80))),
        bytes(5, none),
      ),
    );

const fieldSet =
  (id: string, name: string, value: Bytes, replaced: Bytes, writer: Bytes): Part =>
  (place) =>
    bytes(
      2,
      join(
        text(1, id),
        bytes(2, fieldOf(name, value)),
        bytes(3, replaced),
        count(4, place(writer)),
      ),
    );

const samePoint =
  (id: string, writer: Bytes): Part =>
  (place) =>
    bytes(5, join(text(1, id), bytes(2, none), bytes(3, none), count(4, place(writer))));

const edit = (...changes: ReadonlyArray<Part>): Kind => ({
  field: 4,
  before: (place) => join(...changes.map((change) => bytes(4, change(place)))),
  after: nothing,
});

const start: Kind = { field: 5, before: () => text(4, "work"), after: nothing };

const finish = (run: number): Kind => ({
  field: 6,
  before: () => count(4, run),
  after: () => count(7, 1),
});

const undo = (run: number, ...lines: ReadonlyArray<Part>): Kind => ({
  field: 7,
  before: () => count(4, run),
  after: (place) => join(...lines.map((line) => bytes(7, line(place)))),
});

const wentBack =
  (name: string, value: Bytes, writer: Bytes): Part =>
  (place) =>
    bytes(2, join(text(1, name), bytes(2, value), count(3, place(writer))));

const stayed =
  (name: string, writer: Bytes): Part =>
  (place) =>
    bytes(3, join(text(1, name), count(2, 1), count(3, place(writer))));

const lineOf =
  (id: string, ...parts: ReadonlyArray<Part>): Part =>
  (place) =>
    join(text(1, id), ...parts.map((part) => part(place)));

function newFormat6Log() {
  const entries: Array<Bytes> = [];
  const numbers = new Map<string, number>();

  return {
    entries,
    next: () => entries.length + 1,
    add: (client: string, writer: Bytes, { field, before, after }: Kind): void => {
      const number = (numbers.get(client) ?? 0) + 1;
      const writers = [writer];

      const place: WriterNumber = (named) => {
        const at = writers.findIndex((each) => Buffer.compare(each, named) === 0);

        return at === -1 ? writers.push(named) : at + 1;
      };

      const digest = new Uint8Array(32).fill("d".charCodeAt(0));
      const [first, last] = [before(place), after(place)];

      const content = join(
        text(1, client),
        count(2, number),
        bytes(3, digest),
        first,
        count(5, number),
        last,
      );

      numbers.set(client, number);
      entries.push(
        join(
          count(1, 6),
          ...writers.map((each) => bytes(2, each)),
          count(3, 1000),
          bytes(field, content),
        ),
      );
    },
  };
}

const [ann, ben, dan] = [person("ann"), person("ben"), person("dan")];
const asked = { name: "D1/d", by: "dan" };

function endedRun() {
  const log = newFormat6Log();
  const bot = agent("bot", 2, "ann");
  const [one, two, three] = [wholeValue(1), wholeValue(2), wholeValue(3)];
  const byBot = ["a", "b", "c", "d"].map((name) => fieldSet("card", name, two, one, ann));

  log.add("A", ann, edit(created("card", { a: one, b: one, c: one, d: one })));
  log.add("R", bot, start);
  log.add("R", bot, edit(...byBot));
  log.add("R", bot, finish(2));
  log.add(
    "B",
    ben,
    edit(
      fieldSet("card", "a", three, two, bot),
      fieldSet("card", "b", two, two, bot),
      fieldSet("card", "c", one, two, bot),
      samePoint("card", ann),
    ),
  );

  return {
    log,
    undoIt: (): void => {
      const line = lineOf(
        "card",
        wentBack("d", one, ann),
        ...["a", "b", "c"].map((name) => stayed(name, ben)),
      );

      log.add("D", dan, undo(2, line));
    },
    canvas: {
      card: {
        ...{ place: "ann", point: "0 0 by ben" },
        ...{ a: "3 by ben", b: "2 by ben", c: "1 by ben", d: "1 by ann" },
      },
    },
  };
}

function addOtherRuns({ next, add }: ReturnType<typeof newFormat6Log>): void {
  for (let runs = 0; runs < 1000; runs += 1) {
    const run = next();
    const cat = agent("cat", run, "ben");

    add("C", cat, start);
    add("C", cat, finish(run));
  }
}

/** 5 entries, 1,000 other runs with 2 entries each, and the undo. */
export function undoneLate(): Log {
  const { log, undoIt, canvas } = endedRun();

  addOtherRuns(log);
  undoIt();

  return { entries: log.entries, run: 2, undoneAt: 2006, asked, canvas, tooOld: true };
}

/** The same with the undo first, so a second click comes after 1,000 other runs. */
export function undoneEarly(): Log {
  const { log, undoIt, canvas } = endedRun();

  undoIt();
  addOtherRuns(log);

  return { entries: log.entries, run: 2, undoneAt: 6, asked, canvas, tooOld: true };
}

const tens = [0, 10, 20, 30, 40, 50, 60];

const cards = Array.from({ length: 70 }, (_, at) => `c${String(at).padStart(2, "0")}`);

function byHand(card: string): string {
  if (card === "c00") {
    return long;
  }

  return card === "c01" ? "y" : "z";
}

/**
 * An agent replaces 70 texts of 59,000 bytes in one run, close to the 4 MiB that a run may keep.
 * Then Ann writes on 69 of the cards, and the undo itself is small.
 */
export function largeRun(): Log {
  const { entries, add } = newFormat6Log();
  const bot = agent("bot", 8, "ann");
  const [before, during] = [textValue(long), textValue("y")];
  const last = "c69";

  for (const ten of tens) {
    const some = cards.slice(ten, ten + 10);

    add("A", ann, edit(...some.map((card) => created(card, { body: before }))));
  }

  add("R", bot, start);

  for (const ten of tens) {
    const some = cards.slice(ten, ten + 10);

    add("R", bot, edit(...some.map((card) => fieldSet(card, "body", during, before, ann))));
  }

  for (const ten of tens) {
    const some = cards.slice(ten, ten + 10).filter((card) => card !== last);

    add(
      "A",
      ann,
      edit(...some.map((card) => fieldSet(card, "body", textValue(byHand(card)), during, bot))),
    );
  }

  add(
    "D",
    dan,
    undo(
      8,
      ...cards.map((card) =>
        lineOf(card, card === last ? wentBack("body", before, ann) : stayed("body", ann)),
      ),
    ),
  );

  const canvas = Object.fromEntries(
    cards.map((card) => {
      const body = card === "c00" || card === last ? "the long text" : byHand(card);

      return [card, { place: "ann", point: "0 0 by ann", body: `${body} by ann` }];
    }),
  );

  return { entries, run: 8, undoneAt: 23, asked, canvas, tooOld: false };
}
