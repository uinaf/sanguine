import {
  encodeCoreOutput,
  encodeSnapshotPart,
  idLimit,
  maxBytes,
  maxSize,
  nameLimit,
} from "./messages.ts";
import type { CanvasObject, Change, CoreOutput, SnapshotPart } from "./messages.ts";
import type { Op } from "./run.ts";
import { ann, bot, each, filled, make, set, Story, textOf } from "./story.ts";

const last = "z";
const author = { id: ann.id };

const objectOf = ({ kind }: Change): CanvasObject => {
  if (kind.case !== "create") {
    throw new Error("only a new object is on a full page");
  }

  const { objectId: id, type, fields } = kind.value;

  return { id, type, fields: fields.map((field) => ({ ...field, writer: 1 })) };
};

const textThatFills = (most: number, bytesWith: (text: Change) => number): number => {
  const some = 300;

  return some + most - bytesWith(make(last, ["x"], textOf("x".repeat(some))));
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

const fullPart = (): ReadonlyArray<Op> => {
  const large = filled("a", maxSize.canvasObject);

  const partWith = (text: Change): SnapshotPart => ({
    ...{ format: 1, position: 2, number: 0, more: true, writers: [author] },
    objects: [large, text].map(objectOf).map((object, at) => ({
      ...object,
      fields: object.fields.map((field) => ({ ...field, position: at + 1 })),
      gonePosition: 0,
    })),
    ...{ deletedIds: [], clients: [], runs: [] },
  });

  const length = textThatFills(maxBytes.snapshotPart, (text) =>
    lengthOf(encodeSnapshotPart(partWith(text))),
  );

  return atAndAbove([large], length, [start, rest]);
};

const aroundPage = 5;

const pageOf = (objects: ReadonlyArray<Change>): CoreOutput => ({
  kind: {
    case: "view",
    value: {
      ...{ head: 17, more: true, writers: [author] },
      ...{ objects: objects.map(objectOf), deletedIds: [], clients: [] },
    },
  },
});

const fullPage = (): ReadonlyArray<Op> => {
  const large = Array.from({ length: 16 }, (_, at) =>
    filled(String.fromCodePoint(97 + at), maxSize.canvasObject),
  );

  const length = textThatFills(
    maxBytes.view,
    (text) => lengthOf(encodeCoreOutput(pageOf([...large, text]))) - aroundPage,
  );

  return atAndAbove(large, length, []);
};

const emptyValues = (): ReadonlyArray<Op> => {
  const { edit, start: begin } = new Story();
  const empty = textOf("");
  const names = Array.from({ length: 650 }, (_, at) => String(at).padStart(nameLimit, "n"));
  const ids = ["a", "b", "c", "d"].map((id) => id.repeat(idLimit));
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
  "snapshot: a part of 256 KiB, and one byte more": fullPart(),
  "a page of 4 MiB, and one byte more": fullPage(),
  "snapshot: parts full of empty values": emptyValues(),
};
