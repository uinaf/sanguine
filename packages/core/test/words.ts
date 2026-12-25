import { readFile } from "node:fs/promises";

import {
  type CoreInputKind,
  type CoreOutputKind,
  decodeCoreOutput,
  DropReason,
  encodeCoreInput,
  Fault,
  maxBytes,
  type Proposal,
  StateCopy,
  type View,
} from "../gen/core.ts";
import {
  type Answer,
  type Author,
  type CanvasObject,
  type Change,
  decodeEntry,
  encodeEntry,
  type Entry,
  type Field,
  type Place,
  type Point,
  RefusalReason,
  type SavedEdit,
  type StoredChange,
  type Value,
} from "@sanguine.build/proto/v1";
import { findUnknown } from "@sanguine.build/schema-tool/strict/core";
import { boolean, is, number, string } from "valibot";
import { expect } from "vite-plus/test";

import { readBuilt } from "../../../tools/built.ts";
import { ask, type Core, openCore } from "../src/core.ts";
import "./whole.ts";

const kindBytes = 5;

export type Plain = null | boolean | number | string | Uint8Array;

type Fields = Readonly<Record<string, Plain>>;

const chosen = process.env["SANGUINE_CORE"];

if (chosen !== undefined) {
  process.stderr.write(
    `SANGUINE_CORE: these tests run on ${chosen}, not on the core of the code\n`,
  );
}

const module = await WebAssembly.compile(
  await (chosen === undefined ? readBuilt("core") : readFile(chosen)),
);

/** For a clock, which must not count what `newCore` does with an output. */
export const bareCore = (): Promise<Core> => openCore(module);

/**
 * Looks at the bytes of each output, because decoding drops what the schema does not know. A good
 * output is no assertion, or the guard's numbers of the assertions would change with every step.
 */
export async function newCore(): Promise<Core> {
  const core = await bareCore();

  return {
    step: (input) => {
      const output = core.step(input);

      const unknown = findUnknown("CoreOutput", output);

      if (unknown.length > 0) {
        expect(unknown, "what the schema does not know").toEqual([]);
      }

      return output;
    },
  };
}

/** `ann` works by hand. `bot 7/ann` is the agent bot in run 7, and ann is responsible for it. */
export function authorOf(name: string): Author {
  const [, id = "", run, personId = ""] = /^(\S+)(?: (\d+)\/(.+))?$/u.exec(name) ?? [];

  return { id, ...(run === undefined ? null : { agent: { run: Number(run), personId } }) };
}

export const nameOfAuthor = ({ id, agent }: Author): string =>
  agent === undefined ? id : `${id} ${agent.run}/${agent.personId}`;

function newList(): { place: (writer: string) => number; writers: () => Array<Author> } {
  const names: Array<string> = [];

  return {
    place: (writer) => {
      if (!names.includes(writer)) {
        names.push(writer);
      }

      return names.indexOf(writer) + 1;
    },
    writers: () => names.map(authorOf),
  };
}

/** An object with the names of its writers. */
export type NamedObject = Omit<CanvasObject, "fields" | "placeWriter" | "pointWriter"> & {
  readonly fields: ReadonlyArray<{ name: string; value: Value; writer: string }>;
  readonly placeWriter: string;
  readonly pointWriter: string;
};

/** A copy of all pages, with the names of the writers. */
export type Whole = Omit<View, "objects" | "writers"> & {
  readonly objects: ReadonlyArray<NamedObject>;
};

type Page = { objects: ReadonlyArray<CanvasObject>; writers: ReadonlyArray<Author> };

const numbered = (named: NamedObject, place: (writer: string) => number): CanvasObject => {
  const fields = named.fields.map((field) => ({ ...field, writer: place(field.writer) }));
  const placeWriter = place(named.placeWriter);

  return { ...named, fields, placeWriter, pointWriter: place(named.pointWriter) };
};

export function onePage({ objects, ...rest }: Whole): View {
  const list = newList();
  const all = objects.map((each) => numbered(each, list.place));

  return { ...rest, objects: all, writers: list.writers() };
}

export function withNames({ objects, writers }: Page): Array<NamedObject> {
  const names = writers.map(nameOfAuthor);
  const nameAt = (number: number) => names[number - 1] ?? `nobody has number ${number}`;

  return objects.map((each) => ({
    ...each,
    fields: each.fields.map((field) => ({ ...field, writer: nameAt(field.writer) })),
    placeWriter: nameAt(each.placeWriter),
    pointWriter: nameAt(each.pointWriter),
  }));
}

export function digestOf(name: string): Uint8Array {
  return new Uint8Array(32).fill(name.charCodeAt(0));
}

function value(plain: Plain): Value {
  if (plain === null) {
    return { kind: { case: "nothing", value: {} } };
  }

  if (is(boolean(), plain)) {
    return { kind: { case: "flag", value: plain } };
  }

  if (is(number(), plain)) {
    return { kind: { case: "whole", value: plain } };
  }

  return is(string(), plain)
    ? { kind: { case: "text", value: plain } }
    : { kind: { case: "data", value: plain } };
}

export function plain({ kind }: Value): Plain {
  if (kind.case === "nothing") {
    return null;
  }

  if (kind.case === "unknown") {
    throw new Error("the core gave a value of an unknown kind");
  }

  return kind.value;
}

const listed = (fields: Fields): Array<Field> =>
  Object.entries(fields).map(([name, content]) => ({ name, value: value(content) }));

/** `top 80` or `q 90`: the parent and the order key in hex. */
export function placeOf(text: string): Place {
  const [parent = "", order = ""] = text.split(" ");

  return {
    parentId: parent === "top" ? "" : parent,
    order: Uint8Array.from(order.match(/../gu) ?? [], (byte) => Number.parseInt(byte, 16)),
  };
}

const fromOf = (parent: string) => ({ parentId: parent === "top" ? "" : parent });

export type Spot = readonly [x: number, y: number];

const pointOf = ([x, y]: Spot): Point => ({ x, y });

const usualPlace = "top 80";
const usualSpot: Spot = [0, 0];

export const create = (
  objectId: string,
  fields: Fields = {},
  type = "card",
  place = usualPlace,
  spot = usualSpot,
): Change => ({
  kind: {
    case: "create",
    value: {
      ...{ objectId, type, fields: listed(fields) },
      ...{ place: placeOf(place), point: pointOf(spot) },
    },
  },
});

export const createIn = (objectId: string, place: string, spot = usualSpot): Change =>
  create(objectId, {}, "card", place, spot);

export const setPoint = (objectId: string, from: string, spot: Spot): Change => ({
  kind: { case: "setPoint", value: { objectId, from: fromOf(from), point: pointOf(spot) } },
});

export const setOrder = (objectId: string, place: string): Change => {
  const { parentId, order } = placeOf(place);

  return { kind: { case: "setOrder", value: { objectId, from: { parentId }, order } } };
};

export const moveTo = (
  objectId: string,
  from: string | undefined,
  place: string,
  spot = usualSpot,
): Change => ({
  kind: {
    case: "move",
    value: {
      ...{ objectId, place: placeOf(place), point: pointOf(spot) },
      ...(from === undefined ? null : { from: fromOf(from) }),
    },
  },
});

export const set = (objectId: string, name: string, content: Plain): Change => ({
  kind: { case: "setField", value: { objectId, field: { name, value: value(content) } } },
});

export const remove = (objectId: string, from = "top"): Change => ({
  kind: { case: "delete", value: { objectId, from: fromOf(from) } },
});

/** `A1/x` is edit 1 of client A with digest x. */
export function edit(
  name: string,
  author: string,
  changes: ReadonlyArray<Change>,
  oldestOpenEdit = 1,
): Proposal {
  const [, clientId = "", number = "", digest = ""] = /^(\D+)(\d+)\/(.)$/u.exec(name) ?? [];

  return {
    author: authorOf(author),
    oldestOpenEdit,
    edit: { clientId, number: Number(number), digest: digestOf(digest), changes },
  };
}

/** The time of each group, unless a test says another one. */
export const usualTime = 1000;

export const decideAt = (
  savedAt: number,
  ...proposals: ReadonlyArray<Proposal>
): CoreInputKind => ({ case: "decide", value: { proposals, savedAt } });

export const decide = (...proposals: ReadonlyArray<Proposal>): CoreInputKind =>
  decideAt(usualTime, ...proposals);

export const preview = (...proposals: ReadonlyArray<Proposal>): CoreInputKind => ({
  case: "preview",
  value: { proposals },
});

export const stored = (head: number): CoreInputKind => ({ case: "stored", value: { head } });

export const dropped = (head: number, reason: keyof typeof DropReason): CoreInputKind => ({
  case: "dropped",
  value: { head, reason: DropReason[reason] },
});

export const load = (after: number, ...entries: ReadonlyArray<Uint8Array>): CoreInputKind => ({
  case: "load",
  value: { after, entries },
});

export const read = (copy: keyof typeof StateCopy, page = 0): CoreInputKind => ({
  case: "read",
  value: { copy: StateCopy[copy], page },
});

export const changes = (after: number, page = 0): CoreInputKind => ({
  case: "changes",
  value: { after, page },
});

/** A stored change with the names of its writers, until its entry gives them numbers. */
export type NamedChange = (place: (writer: string) => number) => StoredChange;

export const created =
  (
    objectId: string,
    fields: Fields = {},
    type = "card",
    place = usualPlace,
    spot = usualSpot,
  ): NamedChange =>
  () => ({
    kind: {
      case: "created",
      value: {
        ...{ objectId, type, fields: listed(fields) },
        ...{ place: placeOf(place), point: pointOf(spot) },
      },
    },
  });

export const createdIn = (objectId: string, place: string, spot = usualSpot): NamedChange =>
  created(objectId, {}, "card", place, spot);

export const pointSet =
  (objectId: string, spot: Spot, replaced: Spot, writer: string): NamedChange =>
  (place) => ({
    kind: {
      case: "pointSet",
      value: {
        ...{ objectId, point: pointOf(spot), replaced: pointOf(replaced) },
        replacedWriter: place(writer),
      },
    },
  });

export const orderSet =
  (objectId: string, order: string, replaced: string, writer: string): NamedChange =>
  (place) => ({
    kind: {
      case: "orderSet",
      value: {
        ...{ objectId, order: placeOf(`top ${order}`).order },
        ...{ replaced: placeOf(`top ${replaced}`).order, replacedWriter: place(writer) },
      },
    },
  });

/** A place, a point, and who wrote each of them. */
export type Lay = readonly [place: string, by: string, spot: Spot, by: string];

export const moved =
  (objectId: string, to: string, spot: Spot, [was, placeBy, wasAt, pointBy]: Lay): NamedChange =>
  (place) => ({
    kind: {
      case: "moved",
      value: {
        ...{ objectId, place: placeOf(to), point: pointOf(spot) },
        ...{ replacedPlace: placeOf(was), replacedPlaceWriter: place(placeBy) },
        ...{ replacedPoint: pointOf(wasAt), replacedPointWriter: place(pointBy) },
      },
    },
  });

export const fieldSet =
  (objectId: string, name: string, content: Plain, replaced: Plain, writer?: string): NamedChange =>
  (place) => ({
    kind: {
      case: "fieldSet",
      value: {
        objectId,
        field: { name, value: value(content) },
        replaced: value(replaced),
        replacedWriter: writer === undefined ? 0 : place(writer),
      },
    },
  });

export const madeBy = (who: string): Lay => [usualPlace, who, usualSpot, who];

/** When a test does not say it, ann has put the object where every new one lies. */
export const object = (
  id: string,
  fields: Readonly<Record<string, readonly [Plain, string]>> = {},
  type = "card",
  [place, placeWriter, spot, pointWriter]: Lay = madeBy("ann"),
): NamedObject => ({
  id,
  type,
  ...{ place: placeOf(place), placeWriter, point: pointOf(spot), pointWriter },
  fields: Object.entries(fields).map(([name, [content, writer]]) => ({
    name,
    value: value(content),
    writer,
  })),
});

export const deleted =
  (
    whole: NamedObject,
    ...ancestors: ReadonlyArray<readonly [id: string, spot: Spot]>
  ): NamedChange =>
  (place) => ({
    kind: {
      case: "deleted",
      value: {
        object: numbered(whole, place),
        ancestors: ancestors.map(([id, spot]) => ({ id, point: pointOf(spot) })),
      },
    },
  });

export function entry(
  name: string,
  author: string,
  changes: ReadonlyArray<NamedChange>,
  format = 3,
): Entry {
  const { clientId, number, digest } = edit(name, author, []).edit;
  const list = newList();

  list.place(author);

  const all = changes.map((change) => change(list.place));

  return {
    format,
    writers: list.writers(),
    savedAt: usualTime,
    kind: { case: "edit", value: { clientId, number, digest, changes: all } },
  };
}

/** The same entry with something else in its edit. */
export function withEdit(whole: Entry, other: Partial<SavedEdit>): Entry {
  if (whole.kind.case !== "edit") {
    throw new Error("the entry is of another kind");
  }

  return { ...whole, kind: { case: "edit", value: { ...whole.kind.value, ...other } } };
}

export function bytesOf(whole: Entry): Uint8Array {
  const encoded = encodeEntry(whole);

  if (!encoded.ok) {
    throw new Error(`the test made a wrong entry: ${JSON.stringify(encoded.refusal)}`);
  }

  return encoded.bytes;
}

const nameOf = (numbers: Readonly<Record<string, number>>, number: number): string =>
  Object.entries(numbers).find(([, known]) => known === number)?.[0] ?? `unknown ${number}`;

function sayAnswer({ clientId, editNumber, outcome }: Answer): string {
  const who = `${clientId}${editNumber}`;

  switch (outcome.case) {
    case "saved":
      return `${who} saved at ${outcome.value.position}`;
    case "refused":
      return `${who} refused ${nameOf(RefusalReason, outcome.value.reason)}`;
    default:
      return `${who} ${outcome.case}`;
  }
}

export function readEntries(entries: ReadonlyArray<Uint8Array>): Array<Entry> {
  return entries.map((bytes) => {
    const decoded = decodeEntry(bytes);

    if (!decoded.ok) {
      throw new Error("the core made an entry that the schema refuses");
    }

    return decoded.value;
  });
}

export const readEdits = (entries: ReadonlyArray<Uint8Array>): Array<SavedEdit> =>
  readEntries(entries).map(({ kind }) => {
    if (kind.case !== "edit") {
      throw new Error("the core made an entry of another kind");
    }

    return kind.value;
  });

type Said =
  | string
  | CoreOutputKind
  | { after: number; toStore: Array<Entry> }
  | { answers: Array<string>; after?: number; toSend?: Array<Entry> };

/** What the core said, in the words of the specification. */
export function say(output: CoreOutputKind): Said {
  switch (output.case) {
    case "done":
      return "nothing";
    case "fault":
      return `fault ${nameOf(Fault, output.value)}`;
    case "toStore":
      return { after: output.value.expectedHead, toStore: readEntries(output.value.entries) };
    case "released": {
      const { answers, toSend } = output.value;

      return {
        answers: answers.map(sayAnswer),
        ...(toSend && { after: toSend.after, toSend: readEntries(toSend.entries) }),
      };
    }

    case "known":
      return { answers: output.value.answers.map(sayAnswer) };
    default:
      return output;
  }
}

export const tell = (core: Core, input: CoreInputKind): Said => say(ask(core, input));

/** An object as an id and its values. */
export const plainFields = ({
  id,
  fields,
}: {
  readonly id: string;
  readonly fields: ReadonlyArray<{ readonly name: string; readonly value: Value }>;
}): [string, Record<string, Plain>] => [
  id,
  Object.fromEntries(fields.map((field) => [field.name, plain(field.value)])),
];

/** The same in one line, so that a failed test shows at once what the core did in its place. */
export function brief(core: Core, input: CoreInputKind): string {
  const said = tell(core, input);

  if (is(string(), said)) {
    return said;
  }

  if ("toStore" in said) {
    return `${said.toStore.length} to store after ${said.after}`;
  }

  if ("answers" in said) {
    return said.answers.join(", ");
  }

  return said.case;
}

export const idsOf = ({ objects }: Pick<Whole, "objects">): Array<string> =>
  objects.map(({ id }) => id);

/** Whether each page of a copy is within the limit of a page. */
export function measure(core: Core, copy: "confirmed" | "decided"): Array<string> {
  const pages: Array<string> = [];

  for (let page = 0; ; page += 1) {
    const input = encodeCoreInput({ kind: read(copy, page) });

    if (!input.ok) {
      throw new Error(`the test asked for a wrong page: ${page}`);
    }

    try {
      const bytes = core.step(input.bytes);
      const output = decodeCoreOutput(bytes);

      pages.push(bytes.length <= maxBytes.view + kindBytes ? "fits" : `has ${bytes.length} bytes`);

      if (!output.ok || output.value.kind.case !== "view" || !output.value.kind.value.more) {
        return pages;
      }
    } catch (error) {
      if (!(Error.isError(error) && error.name === "CoreTrapped")) {
        throw error;
      }

      pages.push("the core stopped on it");

      return pages;
    }
  }
}

export function shownObjects(core: Core): Array<NamedObject> {
  const objects: Array<NamedObject> = [];

  for (let page = 0; ; page += 1) {
    const output = ask(core, read("shown", page));

    if (output.case !== "shown") {
      throw new Error(`the core gave ${JSON.stringify(say(output))} and not page ${page}`);
    }

    objects.push(...withNames(output.value));

    if (!output.value.more) {
      return objects;
    }
  }
}

export const shown = (core: Core): Record<string, Record<string, Plain>> =>
  Object.fromEntries(shownObjects(core).map(plainFields));

export function pagesOf(core: Core, copy: "confirmed" | "decided"): Array<View> {
  const pages: Array<View> = [];

  for (;;) {
    const output = ask(core, read(copy, pages.length));

    if (output.case !== "view") {
      throw new Error(`the core gave ${JSON.stringify(say(output))} and not page ${pages.length}`);
    }

    pages.push(output.value);

    if (!output.value.more) {
      return pages;
    }
  }
}

/** All pages of one copy, put together. */
export function view(core: Core, copy: "confirmed" | "decided"): { pages: number; whole: Whole } {
  const pages = pagesOf(core, copy);
  let whole: Whole = { head: 0, objects: [], deletedIds: [], clients: [], more: false };

  for (const page of pages) {
    const { head, deletedIds, clients } = page;
    const last = whole.clients.at(-1);
    const [first, ...others] = clients;

    const joined =
      last !== undefined && first?.clientId === last.clientId
        ? [
            ...whole.clients.slice(0, -1),
            { ...last, settled: [...last.settled, ...first.settled] },
            ...others,
          ]
        : [...whole.clients, ...clients];

    whole = {
      head,
      objects: [...whole.objects, ...withNames(page)],
      deletedIds: [...whole.deletedIds, ...deletedIds],
      clients: joined,
      more: false,
    };
  }

  return { pages: pages.length, whole };
}
