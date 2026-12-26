import { findUnknown } from "@sanguine.build/schema-tool/strict/core";

import { CoreStopped, RuleBroken } from "./failure.ts";
import { decodeCoreOutput, decodeEntry, encodeCoreInput, Fault, StateCopy } from "./messages.ts";
import type {
  AccessEnd,
  Answer,
  Author,
  CanvasObject,
  Changes,
  ClientRecord,
  CoreInputKind,
  CoreOutputKind,
  Entry,
  SettledNumber,
} from "./messages.ts";
import { findDifference } from "./values.ts";
import type { Part } from "./values.ts";
import { packObject, Writers } from "./writers.ts";
import type { NamedObject } from "./writers.ts";

/** Takes one encoded CoreInput and gives one encoded CoreOutput. */
export interface Core {
  readonly step: (input: Uint8Array) => Uint8Array;
}

/** The shipped host gives a promise, and the model needs none. */
export type OpenCore = () => Core | Promise<Core>;

export interface Entries {
  readonly after: number;
  readonly entries: ReadonlyArray<Entry>;
}

/** All pages of one answer to `changes`. */
export type Changed = Pick<Changes, "number" | "whole" | "removedIds"> & {
  readonly objects: ReadonlyArray<NamedObject>;
};

/** One page of an answer to `changes`. */
export type ChangesPage = Changed & Pick<Changes, "more">;

type Batch = Extract<CoreOutputKind, { readonly case: "toStore" }>["value"];

/** What a group stores. `decided` names each edit that the group took, also one without an entry. */
export type ToStore = Entries & Pick<Batch, "decided">;

export interface Output {
  readonly toStore: ToStore | null;
  readonly answers: ReadonlyArray<Answer>;
  readonly known: ReadonlyArray<Answer>;
  readonly changes: Changed | null;
  readonly toSend: Entries | null;
  readonly fault: Fault | null;
  /** What another core or this one said to each part of a snapshot. */
  readonly compared: ReadonlyArray<PartVerdict> | null;
}

/** The edits that a `decide` took. The host sends the others again. */
export const takenOf = <T>(
  sent: ReadonlyArray<T>,
  { toStore, answers }: Output,
): ReadonlyArray<T> => sent.slice(0, (toStore ? toStore.decided : answers).length);

/** Two correct cores can encode an entry in two ways, so its bytes are not part of the output. */
export interface Reply {
  readonly output: Output;
  readonly entries: ReadonlyArray<Uint8Array>;
}

export const encodeInput = (kind: CoreInputKind): Uint8Array => {
  const encoded = encodeCoreInput({ kind });

  if (encoded.ok) {
    return encoded.bytes;
  }

  const { reason, field } = encoded.refusal;
  throw new Error(`the schema refuses this input: ${reason} in ${field}`);
};

const refusalText = ({ reason, at }: { reason: string; at: number }): string =>
  `${reason} at byte ${at}`;

const ask = (core: Core, input: Uint8Array): CoreOutputKind => {
  let bytes: Uint8Array;

  try {
    bytes = core.step(input);
  } catch (error) {
    const trap =
      error instanceof Error && error.name === "CoreTrapped" ? (error.cause ?? error) : error;

    const message = trap instanceof Error ? trap.message : String(trap);
    throw new CoreStopped(message, { cause: error });
  }

  const output = decodeCoreOutput(bytes);

  if (!output.ok) {
    throw new RuleBroken("output: a CoreOutput", "a message", refusalText(output.refusal));
  }

  checkKnown(bytes);

  return output.value.kind;
};

const checkKnown = (bytes: Uint8Array): void => {
  let unknown: ReturnType<typeof findUnknown>;

  try {
    unknown = findUnknown("CoreOutput", bytes);
  } catch (error) {
    const message = error instanceof Error ? error.message : String(error);
    throw new RuleBroken("output: entries that can be read", "an Entry", message);
  }

  const [first] = unknown;

  if (first) {
    const { path, ...part } = first;
    const where = path.replace(/^CoreOutput/, "output");
    throw new RuleBroken(`${where}: nothing unknown`, "a part of the schema", part);
  }
};

export const quiet: Output = {
  fault: null,
  toStore: null,
  answers: [],
  toSend: null,
  known: [],
  changes: null,
  compared: null,
};

export const send = (core: Core, input: Uint8Array): Reply => {
  const output = ask(core, input);

  switch (output.case) {
    case "done":
      return { output: quiet, entries: [] };
    case "toStore": {
      const { expectedHead, entries, decided } = output.value;
      const toStore = { ...readEntries(expectedHead, entries), decided };

      return { output: { ...quiet, toStore }, entries };
    }

    case "released": {
      const { answers, toSend } = output.value;
      const entries = toSend?.entries ?? [];

      const sent = toSend && readEntries(toSend.after, entries);

      const kind = sent?.entries[0]?.kind.case;

      if (answers.length === 0 && kind !== "accessEnded" && kind !== "clientsForgotten") {
        throw new RuleBroken("output.answers: at least one when released", 1, 0);
      }

      return { output: { ...quiet, answers, toSend: sent ?? null }, entries };
    }

    case "known": {
      const { answers } = output.value;

      if (answers.length === 0) {
        throw new RuleBroken("output.known: at least one when known", 1, 0);
      }

      return { output: { ...quiet, known: answers }, entries: [] };
    }

    case "fault":
      return { output: { ...quiet, fault: output.value }, entries: [] };
    case "view":
    case "shown":
    case "changes":
    case "accessEnds":
    case "part":
    case "compared":
    case "unknown":
      throw new RuleBroken("output: the kind for this input", "no page", output.case);
  }
};

export type PartReply =
  | { readonly tag: "part"; readonly part: Uint8Array; readonly more: boolean }
  | { readonly tag: "fault"; readonly fault: Fault };

export const askPart = (core: Core, number: number): PartReply => {
  const output = ask(core, encodeInput({ case: "snapshot", value: { part: number } }));

  if (output.case === "fault") {
    return { tag: "fault", fault: output.value };
  }

  if (output.case !== "part") {
    throw new RuleBroken("snapshot: the kind for this input", "a part", output.case);
  }

  return { tag: "part", part: output.value.part, more: output.value.more };
};

/** All parts of a snapshot of the confirmed copy as it is now. */
export const askAllParts = (core: Core): ReadonlyArray<Uint8Array> => {
  const parts: Array<Uint8Array> = [];

  for (;;) {
    const reply = askPart(core, parts.length);

    if (reply.tag === "fault") {
      throw new RuleBroken("snapshot: the part that follows", "a part", reply.fault);
    }

    parts.push(reply.part);

    if (!reply.more) {
      return parts;
    }
  }
};

/** What a core says about one part of a snapshot. With a fault it says nothing else. */
export interface PartVerdict {
  readonly equal: boolean;
  readonly more: boolean;
  readonly fault: Fault | null;
}

export const comparePart = (core: Core, part: Uint8Array): PartVerdict => {
  const output = ask(core, encodeInput({ case: "comparePart", value: { part } }));

  if (output.case === "fault") {
    return { equal: false, more: false, fault: output.value };
  }

  if (output.case !== "compared") {
    throw new RuleBroken("compared: the kind for this input", "compared", output.case);
  }

  const { equal, more } = output.value;

  return { equal, more, fault: null };
};

/** Each part is equal, and the last answer says that no other part follows. */
export const isRightSnapshot = (verdicts: ReadonlyArray<PartVerdict>): boolean =>
  verdicts.every(({ equal }) => equal) && verdicts.at(-1)?.more === false;

const readEntries = (after: number, entries: ReadonlyArray<Uint8Array>): Entries => ({
  after,
  entries: entries.map((bytes) => {
    const entry = decodeEntry(bytes);

    if (!entry.ok) {
      throw new RuleBroken("entry: an Entry", "a message", refusalText(entry.refusal));
    }

    return entry.value;
  }),
});

export type CopyName = "confirmed" | "decided" | "shown";

export interface Page {
  readonly head: number | null;
  readonly objects: ReadonlyArray<NamedObject>;
  readonly deletedIds: ReadonlyArray<string>;
  readonly clients: ReadonlyArray<ClientRecord>;
  readonly more: boolean;
}

export type PageReply<P = Page> =
  | { readonly tag: "page"; readonly page: P }
  | { readonly tag: "fault"; readonly fault: Fault };

const nameWriters = (
  where: string,
  objects: ReadonlyArray<CanvasObject>,
  writers: ReadonlyArray<Author>,
): ReadonlyArray<NamedObject> => {
  const authorOf = (number: number): Author => {
    const writer = writers[number - 1];

    if (!writer) {
      const rule = `pages.${where}: each writer is on the list of its page`;
      throw new RuleBroken(rule, writers.length, number);
    }

    return writer;
  };

  const named = objects.map((object) => ({
    ...object,
    fields: object.fields.map((field) => ({ ...field, writer: authorOf(field.writer) })),
    placeWriter: authorOf(object.placeWriter),
    pointWriter: authorOf(object.pointWriter),
  }));

  const right = new Writers();

  for (const object of named) {
    packObject(object, right);
  }

  const found = findDifference(right.list, writers);

  if (found) {
    const rule = `pages.${where}: the right list of writers: ${found.path}`;
    throw new RuleBroken(rule, found.model, found.core);
  }

  return named;
};

export const readChangesPage = (
  core: Core,
  after: number,
  page: number,
): PageReply<ChangesPage> => {
  const output = ask(core, encodeInput({ case: "changes", value: { after, page } }));

  if (output.case === "fault") {
    return { tag: "fault", fault: output.value };
  }

  if (output.case === "changes") {
    const { objects, writers, ...rest } = output.value;

    return { tag: "page", page: { ...rest, objects: nameWriters("changes", objects, writers) } };
  }

  throw new RuleBroken("pages.changes: the kind for this input", "a page", output.case);
};

/** Joins the pages of one answer, and holds them to section 3 of SPEC.md. */
export class ChangesReader {
  readonly #objects: Array<NamedObject> = [];
  readonly #removedIds: Array<string> = [];
  readonly #seen = new Set<string>();
  #first: ChangesPage | null = null;

  add(page: ChangesPage): void {
    const first = (this.#first ??= page);
    const { number, whole, objects, removedIds, more } = page;

    if (number !== first.number) {
      throw this.#broken("the same number on every page", first.number, number);
    }

    if (whole !== first.whole) {
      throw this.#broken("the same whole on every page", first.whole, whole);
    }

    if (objects.length > 0 && this.#removedIds.length > 0) {
      throw this.#broken("objects come first", "no object", objects[0]?.id);
    }

    if ((more || page !== first) && objects.length + removedIds.length === 0) {
      throw this.#broken("a part on every page of a longer answer", "a part", "nothing");
    }

    for (const id of [...objects.map((object) => object.id), ...removedIds]) {
      if (this.#seen.has(id)) {
        throw this.#broken("each id once", "a new id", id);
      }

      this.#seen.add(id);
    }

    this.#objects.push(...objects);
    this.#removedIds.push(...removedIds);
  }

  answer(): Changed {
    if (!this.#first) {
      throw new Error("an answer has at least one page");
    }

    const { number, whole } = this.#first;

    return { number, whole, objects: this.#objects, removedIds: this.#removedIds };
  }

  #broken(rule: string, expected: Part, got: Part): RuleBroken {
    return new RuleBroken(`pages.changes: ${rule}`, expected, got);
  }
}

export type AccessPage = Extract<CoreOutputKind, { readonly case: "accessEnds" }>["value"];

export const readAccessPage = (core: Core, page: number): PageReply<AccessPage> => {
  const output = ask(core, encodeInput({ case: "accessEnds", value: { page } }));

  if (output.case === "fault") {
    return { tag: "fault", fault: output.value };
  }

  if (output.case === "accessEnds") {
    return { tag: "page", page: output.value };
  }

  throw new RuleBroken("pages.accessEnds: the kind for this input", "a page", output.case);
};

/** Joins pages that follow each other. The order of the list is compared, and not checked here. */
export const joinAccess = (
  before: ReadonlyArray<AccessEnd>,
  { ends, more }: AccessPage,
  page: number,
): ReadonlyArray<AccessEnd> => {
  if (ends.length === 0 && (more || page > 0)) {
    throw new RuleBroken("pages.accessEnds: somebody on every page of a longer list", 1, 0);
  }

  return [...before, ...ends];
};

export const readAccessEnds = (core: Core): ReadonlyArray<AccessEnd> => {
  let all: ReadonlyArray<AccessEnd> = [];

  for (let page = 0; ; page += 1) {
    const reply = readAccessPage(core, page);

    if (reply.tag === "fault" && reply.fault === Fault.opening && page === 0) {
      return [];
    }

    if (reply.tag === "fault") {
      throw new RuleBroken("pages.accessEnds: the page that follows", "a page", reply.fault);
    }

    all = joinAccess(all, reply.page, page);

    if (!reply.page.more) {
      return all;
    }
  }
};

export const readChanges = (core: Core, after: number): Changed => {
  const reader = new ChangesReader();

  for (let number = 0; ; number += 1) {
    const reply = readChangesPage(core, after, number);

    if (reply.tag === "fault") {
      throw new RuleBroken("pages.changes: the page that follows", "a page", reply.fault);
    }

    reader.add(reply.page);

    if (!reply.page.more) {
      return reader.answer();
    }
  }
};

export const readPage = (core: Core, copy: CopyName, page: number): PageReply => {
  const output = ask(core, encodeInput({ case: "read", value: { copy: StateCopy[copy], page } }));

  if (output.case === "fault") {
    return { tag: "fault", fault: output.value };
  }

  if (output.case === "shown" && copy === "shown") {
    const { objects, writers, more } = output.value;
    const named = nameWriters(copy, objects, writers);

    return { tag: "page", page: { objects: named, more, head: null, deletedIds: [], clients: [] } };
  }

  if (output.case === "view" && copy !== "shown") {
    const { objects, writers, ...rest } = output.value;

    return { tag: "page", page: { ...rest, objects: nameWriters(copy, objects, writers) } };
  }

  throw new RuleBroken(`pages.${copy}: the kind for this copy`, "a page", output.case);
};

export interface ReadWatcher {
  readonly wentOn: (client: ClientRecord) => void;
  readonly paged: (page: Page) => void;
}

/** Joins pages that follow each other, and holds them to what the schema says about View. */
export class CopyReader {
  readonly #copy: CopyName;
  readonly #objects: Array<NamedObject> = [];
  readonly #deletedIds: Array<string> = [];
  readonly #clients: Array<ClientRecord> = [];
  readonly #seen = new Set<string>();
  readonly #watcher: ReadWatcher | undefined;
  #head: number | null = null;
  #pages = 0;

  constructor(copy: CopyName, watcher?: ReadWatcher) {
    this.#copy = copy;
    this.#watcher = watcher;
  }

  add(page: Page): void {
    const { head, objects, deletedIds, clients, more } = page;
    this.#watcher?.paged(page);

    if (this.#pages > 0 && head !== this.#head) {
      throw this.#broken("the same head on every page", this.#head, head);
    }

    if (objects.length > 0 && this.#deletedIds.length + this.#clients.length > 0) {
      throw this.#broken("objects come first", "no object", objects[0]?.id);
    }

    if (deletedIds.length > 0 && this.#clients.length > 0) {
      throw this.#broken("clients come last", "no deleted id", deletedIds[0]);
    }

    if ((more || this.#pages > 0) && objects.length + deletedIds.length + clients.length === 0) {
      throw this.#broken("a part on every page of a longer view", "a part", "nothing");
    }

    this.#head = head;
    this.#pages += 1;

    for (const object of objects) {
      this.#once("objects", object.id);
      this.#objects.push(object);
    }

    for (const id of deletedIds) {
      this.#once("deletedIds", id);
      this.#deletedIds.push(id);
    }

    for (const [at, client] of clients.entries()) {
      const last = this.#clients.at(-1);

      if (at === 0 && last?.clientId === client.clientId) {
        this.#goOn(last, client);
      } else {
        this.#once("clients", client.clientId);
        this.#clients.push(client);
      }
    }
  }

  view(): Omit<Page, "more"> {
    return {
      head: this.#head,
      objects: this.#objects,
      deletedIds: this.#deletedIds,
      clients: this.#clients,
    };
  }

  #goOn(last: ClientRecord, client: ClientRecord): void {
    const number = client.settled[0]?.number ?? 0;
    const before = last.settled.at(-1)?.number ?? 0;

    if (last.floor !== client.floor) {
      throw this.#broken("the same floor when a client goes on", last.floor, client.floor);
    }

    if (number <= before) {
      throw this.#broken("the numbers that follow when a client goes on", before + 1, number);
    }

    this.#clients.splice(-1, 1, { ...last, settled: [...last.settled, ...client.settled] });
    this.#watcher?.wentOn(client);
  }

  #once(list: string, id: string): void {
    const key = `${list} ${id}`;

    if (this.#seen.has(key)) {
      throw this.#broken(`each of ${list} once`, "a new id", id);
    }

    this.#seen.add(key);
  }

  #broken(rule: string, expected: Part, got: Part): RuleBroken {
    return new RuleBroken(`pages.${this.#copy}: ${rule}`, expected, got);
  }
}

type Item =
  | { readonly head: number | null }
  | { readonly object: NamedObject }
  | { readonly deletedId: string }
  | { readonly clientId: string; readonly floor: number }
  | { readonly clientId: string; readonly settled: SettledNumber };

/** Everything in a view, in the one order in which its pages give it. */
export const itemsOf = ({
  head,
  objects,
  deletedIds,
  clients,
}: Omit<Page, "more">): ReadonlyArray<Item> => [
  { head },
  ...objects.map((object) => ({ object })),
  ...deletedIds.map((deletedId) => ({ deletedId })),
  ...clients.flatMap(({ clientId, floor, settled }) => [
    { clientId, floor },
    ...settled.map((one) => ({ clientId, settled: one })),
  ]),
];

const readCopy = (core: Core, copy: CopyName, watcher?: ReadWatcher): Omit<Page, "more"> => {
  const reader = new CopyReader(copy, watcher);

  for (let number = 0; ; number += 1) {
    const reply = readPage(core, copy, number);

    if (reply.tag === "fault" && reply.fault === Fault.opening && number === 0) {
      return whileOpening;
    }

    if (reply.tag === "fault") {
      throw new RuleBroken(`pages.${copy}: the page that follows`, "a page", reply.fault);
    }

    reader.add(reply.page);

    if (!reply.page.more) {
      return reader.view();
    }
  }
};

const whileOpening: Omit<Page, "more"> = { head: -1, objects: [], deletedIds: [], clients: [] };

export interface CopyView {
  readonly head: number;
  readonly objects: ReadonlyArray<NamedObject>;
  readonly deletedIds: ReadonlyArray<string>;
  readonly clients: ReadonlyArray<ClientRecord>;
  /** Only for the confirmed copy. No core gives those of the decided one. */
  readonly accessEnds: ReadonlyArray<AccessEnd>;
}

export const readView = (
  core: Core,
  copy: "confirmed" | "decided",
  watcher?: ReadWatcher,
): CopyView => {
  const { head, ...rest } = readCopy(core, copy, watcher);

  return { head: head ?? 0, ...rest, accessEnds: copy === "confirmed" ? readAccessEnds(core) : [] };
};

export const readShown = (core: Core): ReadonlyArray<NamedObject> =>
  readCopy(core, "shown").objects;
