import { findUnknown } from "@sanguine.build/schema-tool/strict/core";

import { CoreStopped, RuleBroken } from "./failure.ts";
import { decodeCoreOutput, decodeEntry, encodeCoreInput, StateCopy } from "./messages.ts";
import type {
  Answer,
  CanvasObject,
  ClientRecord,
  CoreInputKind,
  CoreOutputKind,
  Entry,
  Fault,
  SettledNumber,
} from "./messages.ts";
import type { Part } from "./values.ts";

/** Takes one encoded CoreInput and gives one encoded CoreOutput. */
export interface Core {
  readonly step: (input: Uint8Array) => Uint8Array;
}

/**
 * One comparison is one attempt, and all its cores get the same object. So a planted break can share
 * something between them, and the next attempt still starts without it.
 */
export type OpenCore = (attempt: object) => Core;

export interface Entries {
  readonly after: number;
  readonly entries: ReadonlyArray<Entry>;
}

export interface Output {
  readonly toStore: Entries | null;
  readonly answers: ReadonlyArray<Answer>;
  readonly toSend: Entries | null;
  readonly fault: Fault | null;
}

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
    const message = error instanceof Error ? error.message : String(error);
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

export const quiet: Output = { fault: null, toStore: null, answers: [], toSend: null };

export const send = (core: Core, input: Uint8Array): Reply => {
  const output = ask(core, input);

  switch (output.case) {
    case "done":
      return { output: quiet, entries: [] };
    case "toStore": {
      const { expectedHead, entries } = output.value;

      return { output: { ...quiet, toStore: readEntries(expectedHead, entries) }, entries };
    }

    case "released": {
      const { answers, toSend } = output.value;
      const entries = toSend?.entries ?? [];

      if (answers.length === 0) {
        throw new RuleBroken("output.answers: at least one when released", 1, 0);
      }

      const sent = toSend && readEntries(toSend.after, entries);

      return { output: { ...quiet, answers, toSend: sent ?? null }, entries };
    }

    case "fault":
      return { output: { ...quiet, fault: output.value }, entries: [] };
    case "view":
    case "shown":
    case "unknown":
      throw new RuleBroken("output: the kind for this input", "no page", output.case);
  }
};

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
  readonly objects: ReadonlyArray<CanvasObject>;
  readonly deletedIds: ReadonlyArray<string>;
  readonly clients: ReadonlyArray<ClientRecord>;
  readonly more: boolean;
}

export type PageReply =
  | { readonly tag: "page"; readonly page: Page }
  | { readonly tag: "fault"; readonly fault: Fault };

export const readPage = (core: Core, copy: CopyName, page: number): PageReply => {
  const output = ask(core, encodeInput({ case: "read", value: { copy: StateCopy[copy], page } }));

  if (output.case === "fault") {
    return { tag: "fault", fault: output.value };
  }

  if (output.case === "shown" && copy === "shown") {
    return { tag: "page", page: { ...output.value, head: null, deletedIds: [], clients: [] } };
  }

  if (output.case === "view" && copy !== "shown") {
    return { tag: "page", page: output.value };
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
  readonly #objects: Array<CanvasObject> = [];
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
  | { readonly object: CanvasObject }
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

    if (reply.tag === "fault") {
      throw new RuleBroken(`pages.${copy}: the page that follows`, "a page", reply.fault);
    }

    reader.add(reply.page);

    if (!reply.page.more) {
      return reader.view();
    }
  }
};

export interface CopyView {
  readonly head: number;
  readonly objects: ReadonlyArray<CanvasObject>;
  readonly deletedIds: ReadonlyArray<string>;
  readonly clients: ReadonlyArray<ClientRecord>;
}

export const readView = (
  core: Core,
  copy: "confirmed" | "decided",
  watcher?: ReadWatcher,
): CopyView => {
  const { head, ...rest } = readCopy(core, copy, watcher);

  return { head: head ?? 0, ...rest };
};

export const readShown = (core: Core): ReadonlyArray<CanvasObject> =>
  readCopy(core, "shown").objects;
