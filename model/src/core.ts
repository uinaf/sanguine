import { decodeCoreOutput, decodeEntry, encodeCoreInput, StateCopy } from "./messages.ts";
import type {
  Answer,
  CanvasObject,
  ClientRecord,
  CoreInputKind,
  CoreOutputKind,
  Entry,
  Fault,
} from "./messages.ts";

/** Takes one encoded CoreInput and gives one encoded CoreOutput. */
export interface Core {
  readonly step: (input: Uint8Array) => Uint8Array;
}

export type OpenCore = () => Core;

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

const ask = (core: Core, input: Uint8Array): CoreOutputKind => {
  const output = decodeCoreOutput(core.step(input));

  if (output.ok) {
    return output.value.kind;
  }

  throw new Error(`the output is not a message: ${output.refusal.reason} at ${output.refusal.at}`);
};

export const quiet: Output = { toStore: null, answers: [], toSend: null, fault: null };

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

      if (answers.length === 0 && entries.length === 0) {
        throw new Error("an empty output must be Done");
      }

      const sent = toSend && readEntries(toSend.after, entries);

      return { output: { ...quiet, answers, toSend: sent ?? null }, entries };
    }

    case "fault":
      return { output: { ...quiet, fault: output.value }, entries: [] };
    case "view":
    case "shown":
    case "unknown":
      throw new Error(`an input got the output ${output.case}`);
  }
};

const readEntries = (after: number, entries: ReadonlyArray<Uint8Array>): Entries => ({
  after,
  entries: entries.map((bytes) => {
    const entry = decodeEntry(bytes);

    if (entry.ok) {
      return entry.value;
    }

    throw new Error(`an entry is not a message: ${entry.refusal.reason} at ${entry.refusal.at}`);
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

  throw new Error(`a read of the ${copy} copy got the output ${output.case}`);
};

class CopyReader {
  readonly objects: Array<CanvasObject> = [];
  readonly deletedIds: Array<string> = [];
  readonly clients: Array<ClientRecord> = [];
  readonly #seen = new Set<string>();

  add({ objects, deletedIds, clients, more }: Page): void {
    if (objects.length > 0 && this.deletedIds.length + this.clients.length > 0) {
      throw new Error("an object comes after the deleted ids or the clients");
    }

    if (deletedIds.length > 0 && this.clients.length > 0) {
      throw new Error("a deleted id comes after the clients");
    }

    if (more && objects.length + deletedIds.length + clients.length === 0) {
      throw new Error("a page is empty and says more");
    }

    for (const object of objects) {
      this.#once("object", object.id);
      this.objects.push(object);
    }

    for (const id of deletedIds) {
      this.#once("deleted id", id);
      this.deletedIds.push(id);
    }

    for (const client of clients) {
      this.#addClient(client);
    }
  }

  #once(what: string, id: string): void {
    const key = `${what} ${id}`;

    if (this.#seen.has(key)) {
      throw new Error(`the pages give the ${key} twice`);
    }

    this.#seen.add(key);
  }

  #addClient(client: ClientRecord): void {
    const last = this.clients.at(-1);

    if (last?.clientId !== client.clientId) {
      this.#once("client", client.clientId);
      this.clients.push(client);

      return;
    }

    const [next] = client.settled;
    const before = last.settled.at(-1)?.number ?? 0;

    if (!next || next.number <= before || last.floor !== client.floor) {
      throw new Error(`the client ${client.clientId} does not go on where the last page ended`);
    }

    this.clients.splice(-1, 1, { ...last, settled: [...last.settled, ...client.settled] });
  }
}

const readCopy = (core: Core, copy: CopyName): Omit<Page, "more"> => {
  const reader = new CopyReader();
  let head: number | null = null;

  for (let number = 0; ; number += 1) {
    const reply = readPage(core, copy, number);

    if (reply.tag === "fault") {
      throw new Error(`page ${number} got the fault ${reply.fault}`);
    }

    const { page } = reply;

    if (number > 0 && page.head !== head) {
      throw new Error("the head changed between two pages");
    }

    ({ head } = page);
    reader.add(page);

    if (!page.more) {
      const { objects, deletedIds, clients } = reader;

      return { head, objects, deletedIds, clients };
    }
  }
};

export interface CopyView {
  readonly head: number;
  readonly objects: ReadonlyArray<CanvasObject>;
  readonly deletedIds: ReadonlyArray<string>;
  readonly clients: ReadonlyArray<ClientRecord>;
}

export const readView = (core: Core, copy: "confirmed" | "decided"): CopyView => {
  const { head, ...rest } = readCopy(core, copy);

  return { head: head ?? 0, ...rest };
};

export const readShown = (core: Core): ReadonlyArray<CanvasObject> =>
  readCopy(core, "shown").objects;
