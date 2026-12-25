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
  type CanvasObject,
  type Change,
  decodeEntry,
  encodeEntry,
  type Entry,
  type Field,
  RefusalReason,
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

export const create = (objectId: string, fields: Fields = {}, type = "card"): Change => ({
  kind: { case: "create", value: { objectId, type, fields: listed(fields) } },
});

export const set = (objectId: string, name: string, content: Plain): Change => ({
  kind: { case: "setField", value: { objectId, field: { name, value: value(content) } } },
});

export const remove = (objectId: string): Change => ({
  kind: { case: "delete", value: { objectId } },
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
    author: { id: author },
    oldestOpenEdit,
    edit: { clientId, number: Number(number), digest: digestOf(digest), changes },
  };
}

export const decide = (...proposals: ReadonlyArray<Proposal>): CoreInputKind => ({
  case: "decide",
  value: { proposals },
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

export const created = (objectId: string, fields: Fields = {}, type = "card"): StoredChange => ({
  kind: { case: "created", value: { objectId, type, fields: listed(fields) } },
});

export const fieldSet = (
  objectId: string,
  name: string,
  content: Plain,
  replaced: Plain,
  writer?: string,
): StoredChange => ({
  kind: {
    case: "fieldSet",
    value: {
      objectId,
      field: { name, value: value(content) },
      replaced: value(replaced),
      ...(writer === undefined ? null : { replacedWriter: { id: writer } }),
    },
  },
});

export const object = (
  id: string,
  fields: Readonly<Record<string, readonly [Plain, string]>> = {},
  type = "card",
): CanvasObject => ({
  id,
  type,
  fields: Object.entries(fields).map(([name, [content, writer]]) => ({
    name,
    value: value(content),
    writer: { id: writer },
  })),
});

export const deleted = (whole: CanvasObject): StoredChange => ({
  kind: { case: "deleted", value: { object: whole } },
});

export function entry(
  name: string,
  author: string,
  changes: ReadonlyArray<StoredChange>,
  format = 1,
): Entry {
  const { edit: asked } = edit(name, author, []);

  return {
    format,
    author: { id: author },
    clientId: asked.clientId,
    editNumber: asked.number,
    digest: asked.digest,
    changes,
  };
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
export const plainFields = ({ id, fields }: CanvasObject): [string, Record<string, Plain>] => [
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

export const idsOf = ({ objects }: View): Array<string> => objects.map(({ id }) => id);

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

export function shownObjects(core: Core): Array<CanvasObject> {
  const objects: Array<CanvasObject> = [];

  for (let page = 0; ; page += 1) {
    const output = ask(core, read("shown", page));

    if (output.case !== "shown") {
      throw new Error(`the core gave ${JSON.stringify(say(output))} and not page ${page}`);
    }

    objects.push(...output.value.objects);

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
export function view(core: Core, copy: "confirmed" | "decided"): { pages: number; whole: View } {
  const pages = pagesOf(core, copy);
  let whole: View = { head: 0, objects: [], deletedIds: [], clients: [], more: false };

  for (const { head, objects, deletedIds, clients } of pages) {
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
      objects: [...whole.objects, ...objects],
      deletedIds: [...whole.deletedIds, ...deletedIds],
      clients: joined,
      more: false,
    };
  }

  return { pages: pages.length, whole };
}
