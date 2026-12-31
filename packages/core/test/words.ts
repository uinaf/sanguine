import { largestName } from "@sanguine.build/core/inside";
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
  type EntryKind,
  KeptReason,
  type Point,
  RunEnd,
  type RunRequestKind,
  type Sender,
  type UndoneObject,
  type Field,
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

export type Fields = Readonly<Record<string, Plain>>;

const chosen = process.env["SANGUINE_CORE"];

if (chosen !== undefined) {
  process.stderr.write(
    `SANGUINE_CORE: these tests run on ${chosen}, not on the core of the code\n`,
  );
}

export const module = await WebAssembly.compile(
  await (chosen === undefined ? readBuilt("core") : readFile(chosen)),
);

/** For a clock, which must not count what `newCore` does with an output. */
export const bareCore = (): Promise<Core> => openCore(module);

/** Looks at the bytes of each output, because decoding drops what the schema does not know. */
export async function newCore(): Promise<Core> {
  const core = await bareCore();

  return {
    ...core,
    step: (input) => {
      const output = core.step(input);

      expect(findUnknown("CoreOutput", output), "what the schema does not know").toEqual([]);

      return output;
    },
  };
}

/** `ann` works by hand. `bot 7/ann` is the agent bot in run 7, and ann is responsible for it. */
export function authorOf(name: string): Author {
  const [, id = "", run, personId = ""] = /^(\S+)(?: (\d+)\/(.+))?$/u.exec(name) ?? [];

  return { id, ...(run === undefined ? null : { agent: { run: Number(run), personId } }) };
}

export function senderOf(name: string): { sender: Sender; run: number } {
  const [, bot = "", person = ""] = /^(\S+) for (.+)$/u.exec(name) ?? [];

  if (bot !== "") {
    return { sender: { id: bot, agent: { personId: person } }, run: 0 };
  }

  const { id, agent } = authorOf(name);

  return {
    sender: { id, ...(agent && { agent: { personId: agent.personId } }) },
    run: agent?.run ?? 0,
  };
}

export const nameOfAuthor = ({ id, agent }: Author): string =>
  agent === undefined ? id : `${id} ${agent.run}/${agent.personId}`;

export const nameOfSender = ({ id, agent }: Sender): string =>
  agent === undefined ? id : `${id} for ${agent.personId}`;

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
  readonly placeWriter: string;
  readonly pointWriter: string;
  readonly fields: ReadonlyArray<{ name: string; value: Value; writer: string }>;
};

/** A copy of all pages, with the names of the writers. */
export type Whole = Omit<View, "objects" | "writers"> & {
  readonly objects: ReadonlyArray<NamedObject>;
};

type Page = { objects: ReadonlyArray<CanvasObject>; writers: ReadonlyArray<Author> };

const numbered = (named: NamedObject, place: (writer: string) => number): CanvasObject => ({
  ...named,
  fields: named.fields.map((field) => ({ ...field, writer: place(field.writer) })),
  placeWriter: place(named.placeWriter),
  pointWriter: place(named.pointWriter),
});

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

export type Spot = {
  /** The parent, or nothing at the top. */
  readonly in?: string;
  /** The order key in hex. */
  readonly order?: string;
  readonly x?: number;
  readonly y?: number;
};

const keyOf = (order = "80"): Uint8Array => new Uint8Array(Buffer.from(order, "hex"));

const spotted = ({ in: parentId = "", order, x = 0, y = 0 }: Spot = {}) => ({
  place: { parentId, order: keyOf(order) },
  point: { x, y },
});

export const createAt = (objectId: string, spot: Spot, fields: Fields = {}): Change => ({
  seenUpTo: 0,
  kind: {
    case: "create",
    value: { objectId, type: "card", fields: listed(fields), ...spotted(spot) },
  },
});

/** Without `from` the person did not say where the object was. */
export const move = (objectId: string, spot: Spot, from?: string): Change => ({
  seenUpTo: 0,
  kind: {
    case: "move",
    value: { objectId, ...spotted(spot), ...(from !== undefined && { from: { parentId: from } }) },
  },
});

export const setPoint = (objectId: string, x: number, from = ""): Change => ({
  seenUpTo: 0,
  kind: { case: "setPoint", value: { objectId, from: { parentId: from }, point: { x, y: 0 } } },
});

export const setOrder = (objectId: string, order: string, from = ""): Change => ({
  seenUpTo: 0,
  kind: {
    case: "setOrder",
    value: { objectId, from: { parentId: from }, order: keyOf(order) },
  },
});

export const create = (objectId: string, fields: Fields = {}, type = "card"): Change => ({
  seenUpTo: 0,
  kind: { case: "create", value: { objectId, type, fields: listed(fields), ...spotted() } },
});

export const set = (objectId: string, name: string, content: Plain): Change => ({
  seenUpTo: 0,
  kind: { case: "setField", value: { objectId, field: { name, value: value(content) } } },
});

export const remove = (objectId: string, from = ""): Change => ({
  seenUpTo: 0,
  kind: { case: "delete", value: { objectId, from: { parentId: from } } },
});

/** `A1/x` is edit 1 of client A with digest x. */
export function edit(
  name: string,
  author: string,
  changes: ReadonlyArray<Change>,
  oldestOpenEdit = 1,
): Proposal {
  const [, clientId = "", number = "", digest = ""] = /^(\D+)(\d+)\/(.)$/u.exec(name) ?? [];

  const { sender, run } = senderOf(author);

  return {
    sender,
    oldestOpenEdit,
    edit: {
      ...{ clientId, number: Number(number), digest: digestOf(digest), changes, run },
      countsIn: run === 0 ? "" : "history",
      ...largestName,
    },
  };
}

/** The same edit, with its numbers from another history. */
export const from = (countsIn: string, asked: Proposal): Proposal => ({
  ...asked,
  edit: { ...asked.edit, countsIn },
});

/** The same edit, of an agent that had seen the canvas up to a position of a history. */
export const seenUpTo = (position: number, asked: Proposal, countsIn = "history"): Proposal => ({
  ...asked,
  edit: {
    ...asked.edit,
    countsIn,
    changes: asked.edit.changes.map((change) => ({ ...change, seenUpTo: position })),
  },
});

/** An edit with a request about a run in place of changes. */
export function asks(name: string, author: string, kind: RunRequestKind, oldestOpenEdit = 1) {
  const { edit: empty, ...rest } = edit(name, author, [], oldestOpenEdit);

  return { ...rest, edit: { ...empty, countsIn: "history", request: { kind } } } satisfies Proposal;
}

export const startRun = (name = "work", plannedObjects = 0): RunRequestKind => ({
  case: "startRun",
  value: { name, plannedObjects },
});

export const endRun = (run: number, reason: keyof typeof RunEnd = "finished"): RunRequestKind => ({
  case: "endRun",
  value: { run, reason: RunEnd[reason] },
});

export const undoRun = (run: number): RunRequestKind => ({ case: "undoRun", value: { run } });

/** The time of each group, unless a test says another one. */
export const usualTime = 1000;

export const decideAt = (
  savedAt: number,
  ...proposals: ReadonlyArray<Proposal>
): CoreInputKind => ({ case: "decide", value: { proposals, savedAt, heldIds: [] } });

export const decide = (...proposals: ReadonlyArray<Proposal>): CoreInputKind =>
  decideAt(usualTime, ...proposals);

/** A group while somebody holds these objects. */
export const decideWhile = (
  held: ReadonlyArray<string>,
  ...proposals: ReadonlyArray<Proposal>
): CoreInputKind => ({
  case: "decide",
  value: { proposals, savedAt: usualTime, heldIds: held },
});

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
  (objectId: string, fields: Fields = {}, type = "card", spot: Spot = {}): NamedChange =>
  () => ({
    kind: { case: "created", value: { objectId, type, fields: listed(fields), ...spotted(spot) } },
  });

export const pointSet =
  (objectId: string, x: number, y: number, replaced: Point, writer: string): NamedChange =>
  (place) => ({
    kind: {
      case: "pointSet",
      value: { objectId, point: { x, y }, replaced, replacedWriter: place(writer) },
    },
  });

/** One writer wrote both the place and the point that it replaced. */
export const moved =
  (objectId: string, spot: Spot, replaced: Spot, writer: string): NamedChange =>
  (place) => {
    const [now, before] = [spotted(spot), spotted(replaced)];

    return {
      kind: {
        case: "moved",
        value: {
          ...{ objectId, ...now },
          ...{ replacedPlace: before.place, replacedPlaceWriter: place(writer) },
          ...{ replacedPoint: before.point, replacedPointWriter: place(writer) },
        },
      },
    };
  };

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

export const object = (
  id: string,
  fields: Readonly<Record<string, readonly [Plain, string]>> = {},
  type = "card",
  by = "ann",
  spot: Spot = {},
): NamedObject => ({
  ...{ id, type, ...spotted(spot), placeWriter: by, pointWriter: by },
  fields: Object.entries(fields).map(([name, [content, writer]]) => ({
    name,
    value: value(content),
    writer,
  })),
});

export const deleted =
  (whole: NamedObject): NamedChange =>
  (place) => ({
    kind: { case: "deleted", value: { object: numbered(whole, place), ancestors: [] } },
  });

/** An entry about a run, in place of a saved edit. */
export function entryOf(
  name: string,
  author: string,
  kind: (
    asked: Pick<SavedEdit, "clientId" | "number" | "digest" | "oldestOpenEdit">,
    place: (writer: string) => number,
  ) => EntryKind,
): Entry {
  const { clientId, number, digest } = edit(name, author, []).edit;
  const list = newList();

  list.place(author);

  const made = kind({ clientId, number, digest, oldestOpenEdit: 1 }, list.place);

  return { format: 6, writers: list.writers(), savedAt: usualTime, kind: made };
}

export const started = (name: string, author: string, called = "work", plannedObjects = 0): Entry =>
  entryOf(name, author, (asked) => ({
    case: "runStarted",
    value: { ...asked, name: called, plannedObjects },
  }));

export const ended = (
  name: string,
  author: string,
  run: number,
  reason: keyof typeof RunEnd = "finished",
): Entry =>
  entryOf(name, author, (asked) => ({
    case: "runEnded",
    value: { ...asked, run, reason: RunEnd[reason] },
  }));

/** What an undo says about one object, with the names of the writers. */
export type NamedLine = (place: (writer: string) => number) => UndoneObject;

const nothingSaid = {
  ...{ back: [], keptFields: [], removed: false },
  ...{ placeStays: KeptReason.unspecified, placeWriter: 0 },
  ...{ pointStays: KeptReason.unspecified, pointWriter: 0 },
  ...{ objectStays: KeptReason.unspecified, objectWriter: 0 },
};

/** `back` has the earlier value with its writer, or nothing when the field goes away. */
export const line =
  (
    objectId: string,
    back: Readonly<Record<string, readonly [] | readonly [Plain, string]>>,
    kept: Readonly<Record<string, string | { readonly held: string }>> = {},
  ): NamedLine =>
  (place) => ({
    ...nothingSaid,
    objectId,
    back: Object.entries(back).map(([name, [earlier, writer]]) => ({
      name,
      ...(earlier === undefined || writer === undefined
        ? { writer: 0 }
        : { value: value(earlier), writer: place(writer) }),
    })),
    keptFields: Object.entries(kept).map(([field, by]) => ({
      field,
      reason: is(string(), by) ? KeptReason.changed : KeptReason.held,
      writer: place(is(string(), by) ? by : by.held),
    })),
  });

/** A line about the whole object. */
export const lineWith =
  (objectId: string, part: Partial<UndoneObject>): NamedLine =>
  () => ({ ...nothingSaid, objectId, ...part });

export const goneLine = (objectId: string): NamedLine =>
  lineWith(objectId, { objectStays: KeptReason.deleted });

/** An object that an undo brought back, as it is after it. */
export type NamedReturn = {
  readonly object: NamedObject;
  readonly elsewhere?: true;
  readonly clamped?: true;
};

export const undoneWith = (
  name: string,
  author: string,
  run: number,
  returned: ReadonlyArray<NamedReturn>,
  ...lines: ReadonlyArray<NamedLine>
): Entry =>
  entryOf(name, author, (asked, place) => {
    const objects = lines.map((each) => each(place));

    return {
      case: "undo",
      value: {
        ...{ ...asked, run, objects },
        returned: returned.map(({ object: whole, elsewhere = false, clamped = false }) => ({
          object: numbered(whole, place),
          ...{ elsewhere, clamped },
        })),
      },
    };
  });

export const undone = (
  name: string,
  author: string,
  run: number,
  ...lines: ReadonlyArray<NamedLine>
): Entry => undoneWith(name, author, run, [], ...lines);

export function entry(
  name: string,
  author: string,
  changes: ReadonlyArray<NamedChange>,
  format = 6,
): Entry {
  const { clientId, number, digest } = edit(name, author, []).edit;
  const list = newList();

  list.place(author);

  const all = changes.map((change) => change(list.place));

  return {
    format,
    writers: list.writers(),
    savedAt: usualTime,
    kind: { case: "edit", value: { clientId, number, digest, oldestOpenEdit: 1, changes: all } },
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
    case "undone":
      return `${who} undone at ${outcome.value.position}`;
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

/** Saves all edits as a host does: what a group does not take goes with the next one. */
export function saveAll(core: Core, ...proposals: ReadonlyArray<Proposal>): void {
  let left = proposals;

  while (left.length > 0) {
    const said = ask(core, decide(...left));

    if (said.case !== "toStore") {
      throw new Error(`the core gave ${said.case}`);
    }

    const { expectedHead, entries, decided } = said.value;

    ask(core, stored(expectedHead + entries.length));
    left = left.slice(decided.length);
  }
}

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

export const givePart = (part: number): CoreInputKind => ({ case: "snapshot", value: { part } });

export const loadPart = (part: Uint8Array): CoreInputKind => ({
  case: "loadPart",
  value: { part },
});

export function take(core: Core, number: number): { bytes: Uint8Array; more: boolean } {
  const output = ask(core, givePart(number));

  if (output.case !== "part") {
    throw new Error(`the core gave ${output.case} and not part ${number}`);
  }

  return { bytes: output.value.part, more: output.value.more };
}

export function takeAll(
  core: Core,
  between: (number: number) => void = () => {},
): Array<Uint8Array> {
  const parts: Array<Uint8Array> = [];

  for (;;) {
    const { bytes, more } = take(core, parts.length);

    parts.push(bytes);

    if (!more) {
      return parts;
    }

    between(parts.length - 1);
  }
}
