import { encodeCoreOutput, encodeSnapshotPart, idLimit, maxBytes, maxSize } from "./messages.ts";
import type { CanvasObject, Change, CoreOutput, Field, SnapshotPart } from "./messages.ts";
import type { Op } from "./run.ts";
import { ann, bot, each, filled, make, set, Story, textOf } from "./story.ts";

const last = "z";

const withWriter = (fields: ReadonlyArray<Field>): CanvasObject["fields"] =>
  fields.map((field) => ({ ...field, writer: 1 }));

const objectOf = ({ kind }: Change): CanvasObject => {
  if (kind.case !== "create") {
    throw new Error("only a new object is on a full page");
  }

  const { objectId: id, type, place, point, fields } = kind.value;
  const byFirst = { placeWriter: 1, pointWriter: 1 };

  return { id, type, place, point, ...byFirst, fields: withWriter(fields) };
};

const textThatFills = (most: number, bytesWith: (text: Change) => number): number => {
  const leftWith = (length: number): number =>
    most - bytesWith(make(last, ["x"], textOf("x".repeat(length))));

  let length = 1;

  for (let left = leftWith(length); left !== 0; left = leftWith(length)) {
    if (length + left < 1 || left < 0) {
      throw new Error(`no text fills exactly ${most} bytes`);
    }

    length += left > 16 ? left - 16 : 1;
  }

  return length;
};

const lengthOf = (encoded: ReturnType<typeof encodeSnapshotPart>): number => {
  if (!encoded.ok) {
    throw new Error(`the schema refuses this full page: ${JSON.stringify(encoded.refusal)}`);
  }

  return encoded.bytes.length;
};

const atAndAbove = (
  objects: ReadonlyArray<Change>,
  length: number,
  after: ReadonlyArray<Op>,
): ReadonlyArray<Op> => {
  const { edit } = new Story();
  const text = (more: number) => textOf("x".repeat(length + more));

  return [
    ...each(...objects.map((object) => edit(ann, object))),
    ...each(edit(ann, make(last, ["x"], text(0)))),
    ...after,
    ...each(edit(ann, set(last, "x", text(1)))),
    ...after,
  ];
};

const start: Op = { tag: "part", turn: "start" };
const rest: Op = { tag: "part", turn: "rest" };

const partOf = (objects: ReadonlyArray<Change>, writer: string): SnapshotPart => ({
  ...{ format: 1, position: 2, number: 0, more: true, writers: [{ id: writer }] },
  objects: objects.map(objectOf).map((object, at) => ({
    ...object,
    fields: object.fields.map((field) => ({ ...field, position: at + 1 })),
    placePosition: at + 1,
    pointPosition: at + 1,
    gonePosition: 0,
  })),
  ...{ forgottenRun: 0, deletedIds: [], clients: [], runs: [], lastStops: [], accessEnds: [] },
});

const aroundPage = 5;

const pageOf = (objects: ReadonlyArray<Change>, writer: string): CoreOutput => ({
  kind: {
    case: "view",
    value: {
      ...{ head: 17, more: true, writers: [{ id: writer }] },
      ...{ objects: objects.map(objectOf), deletedIds: [], clients: [] },
    },
  },
});

const largeObjects = (count: number): ReadonlyArray<Change> =>
  Array.from({ length: count }, (_, at) =>
    filled(String.fromCodePoint(97 + at), maxSize.canvasObject),
  );

interface Full {
  readonly objects: ReadonlyArray<Change>;
  readonly length: number;
  readonly bytesWith: (more: number, writer?: string) => number;
}

const fullWith = (
  most: number,
  objects: ReadonlyArray<Change>,
  bytesOf: (objects: ReadonlyArray<Change>, writer: string) => number,
): Full => {
  const length = textThatFills(most, (text) => bytesOf([...objects, text], ann.id));

  const bytesWith = (more: number, writer = ann.id): number =>
    bytesOf([...objects, make(last, ["x"], textOf("x".repeat(length + more)))], writer);

  return { objects, length, bytesWith };
};

export const fullPart = fullWith(maxBytes.snapshotPart, largeObjects(1), (objects, writer) =>
  lengthOf(encodeSnapshotPart(partOf(objects, writer))),
);

export const fullPage = fullWith(
  maxBytes.view,
  largeObjects(16),
  (objects, writer) => lengthOf(encodeCoreOutput(pageOf(objects, writer))) - aroundPage,
);

const emptyValues = (): ReadonlyArray<Op> => {
  const { edit, start: begin } = new Story();
  const empty = textOf("");
  const names = Array.from({ length: 500 }, (_, at) => String(at).padStart(idLimit, "n"));
  const ids = ["a", "b", "c", "d", "e", "f", "g", "h"].map((id) => id.repeat(idLimit));
  const agent = bot(ids.length + 1);

  return [
    ...each(...ids.map((id) => edit(ann, make(id, names, empty)))),
    ...each(begin(agent)),
    ...each(...ids.map((id) => edit(agent, ...names.map((name) => set(id, name, empty))))),
    start,
    rest,
  ];
};

export const fullCases = {
  "snapshot: a part of 256 KiB, and one byte more": atAndAbove(fullPart.objects, fullPart.length, [
    start,
    rest,
  ]),
  "a page of 4 MiB, and one byte more": atAndAbove(fullPage.objects, fullPage.length, []),
  "snapshot: parts full of empty values": emptyValues(),
};
