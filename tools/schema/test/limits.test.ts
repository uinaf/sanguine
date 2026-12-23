import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import { resolve } from "node:path";
import { test } from "node:test";
import * as v1 from "../../../proto/gen/v1.ts";
import { readSchema } from "../src/model.ts";

const schema = readSchema(
  readFileSync(resolve(import.meta.dirname, "../../../proto/v1/sanguine.proto"), "utf8"),
);

const PAD_HEAD = 7;

/** A field that the schema does not have, of exactly this many bytes. */
const pad = (size: number): Uint8Array => {
  assert.ok(size >= PAD_HEAD);
  const out = new Uint8Array(size);
  let rest = size - PAD_HEAD;
  out.set([0xfa, 0x07]);

  for (let index = 2; index < PAD_HEAD; index += 1) {
    out[index] = (rest % 128) + (index < PAD_HEAD - 1 ? 128 : 0);
    rest = Math.floor(rest / 128);
  }

  return out;
};

const digest = new Uint8Array(32);
const author = { id: "a" };
const edit = { clientId: "c", number: 1, digest, changes: [] };
const entry = { format: 1, author, clientId: "c", editNumber: 1, digest, changes: [] };

interface Limited {
  readonly message: string;
  readonly within: string;
  readonly limit: number;
  readonly write: (unknown: Uint8Array | undefined) => v1.Encoded;
  readonly read: (data: Uint8Array) => v1.Decoded<unknown>;
  readonly tooLong: v1.WriteRefusal;
}

const input = (kind: v1.CoreInputKind): v1.Encoded => v1.encodeCoreInput({ kind });
const output = (kind: v1.CoreOutputKind): v1.Encoded => v1.encodeCoreOutput({ kind });

const root = (
  message: string,
  limit: number,
  write: Limited["write"],
  read: Limited["read"],
): Limited => ({
  message,
  within: "itself",
  limit,
  write,
  read,
  tooLong: { reason: "message_too_large", field: message },
});

const limited: readonly Limited[] = [
  root("Edit", 1_048_576, (unknown) => v1.encodeEdit({ ...edit, unknown }), v1.decodeEdit),
  root(
    "EditContent",
    1_048_576,
    (unknown) => v1.encodeEditContent({ changes: [], unknown }),
    v1.decodeEditContent,
  ),
  root("Entry", 8_388_608, (unknown) => v1.encodeEntry({ ...entry, unknown }), v1.decodeEntry),
  root(
    "CoreInput",
    33_555_456,
    (unknown) => v1.encodeCoreInput({ kind: { case: "unknown" }, unknown }),
    v1.decodeCoreInput,
  ),
  root(
    "CoreOutput",
    301_989_888,
    (unknown) => v1.encodeCoreOutput({ kind: { case: "unknown" }, unknown }),
    v1.decodeCoreOutput,
  ),
  root(
    "ClientMessage",
    1_052_672,
    (unknown) => v1.encodeClientMessage({ oldestOpenEdit: 1, kind: { case: "unknown" }, unknown }),
    v1.decodeClientMessage,
  ),
  root(
    "ServerMessage",
    16_777_216,
    (unknown) => v1.encodeServerMessage({ kind: { case: "unknown" }, unknown }),
    v1.decodeServerMessage,
  ),
  {
    message: "Edit",
    within: "Proposal",
    limit: 1_048_576,
    write: (unknown) =>
      input({
        case: "decide",
        value: { proposals: [{ author, oldestOpenEdit: 1, edit: { ...edit, unknown } }] },
      }),
    read: v1.decodeCoreInput,
    tooLong: { reason: "too_long", field: "Proposal.edit" },
  },
  {
    message: "Edit",
    within: "ClientMessage",
    limit: 1_048_576,
    write: (unknown) =>
      v1.encodeClientMessage({
        oldestOpenEdit: 1,
        kind: { case: "edit", value: { ...edit, unknown } },
      }),
    read: v1.decodeClientMessage,
    tooLong: { reason: "too_long", field: "ClientMessage.edit" },
  },
  {
    message: "ShowOpenEdits",
    within: "CoreInput",
    limit: 33_554_432,
    write: (unknown) => input({ case: "preview", value: { proposals: [], unknown } }),
    read: v1.decodeCoreInput,
    tooLong: { reason: "too_long", field: "CoreInput.preview" },
  },
  {
    message: "View",
    within: "CoreOutput",
    limit: 4_194_304,
    write: (unknown) =>
      output({
        case: "view",
        value: { head: 0, objects: [], deletedIds: [], clients: [], more: false, unknown },
      }),
    read: v1.decodeCoreOutput,
    tooLong: { reason: "too_long", field: "CoreOutput.view" },
  },
  {
    message: "Shown",
    within: "CoreOutput",
    limit: 4_194_304,
    write: (unknown) => output({ case: "shown", value: { objects: [], more: false, unknown } }),
    read: v1.decodeCoreOutput,
    tooLong: { reason: "too_long", field: "CoreOutput.shown" },
  },
];

const oneMore = (data: Uint8Array): Uint8Array => {
  const out = new Uint8Array(data.length + 1);
  out.set(data);

  return out;
};

/** The same message, but the nested one says that it has one byte more. */
const longer = (data: Uint8Array, limit: number): Uint8Array => {
  const digits = (value: number): Buffer =>
    Buffer.from([(value % 128) + 128, (Math.floor(value / 128) % 128) + 128]);
  const at = Buffer.from(data.buffer, data.byteOffset, 64).indexOf(digits(limit));
  assert.ok(at > 0);
  const out = data.slice();
  out[at] = 129;

  return out;
};

/** Encoded size of the smallest message of each kind, without padding. */
const emptySize = new Map([
  ["Edit", 39],
  ["Entry", 46],
  ["ClientMessage", 2],
]);

test("every place where a message has its own limit is in this test", () => {
  const places = schema.messages.flatMap(({ name, maxBytes, root: isRoot }) =>
    maxBytes === undefined
      ? []
      : [
          ...(isRoot === undefined ? [] : [`${name} in itself`]),
          ...schema.messages
            .filter(({ fields }) =>
              fields.some(({ type }) => type.kind === "message" && type.name === name),
            )
            .map((outer) => `${name} in ${outer.name}`),
        ],
  );
  assert.deepEqual(
    limited.map(({ message, within }) => `${message} in ${within}`).toSorted(),
    places.toSorted(),
  );
});

for (const { message, within, limit, write, read, tooLong } of limited) {
  test(`${message} in ${within} may have ${limit} bytes and not one more`, () => {
    const room = limit - (emptySize.get(message) ?? 0);
    const full = write(pad(room));
    assert.ok(full.ok, full.ok ? "" : `${full.refusal.reason} ${full.refusal.field}`);
    assert.ok(full.bytes.length >= limit && full.bytes.length < limit + 64);
    const back = read(full.bytes);
    assert.ok(back.ok, back.ok ? "" : `${back.refusal.reason} at ${back.refusal.at}`);

    assert.deepEqual(write(pad(room + 1)), { ok: false, refusal: tooLong });

    const refused = read(within === "itself" ? oneMore(full.bytes) : longer(full.bytes, limit));
    assert.ok(!refused.ok);
    assert.equal(refused.refusal.reason, tooLong.reason);
  });
}

const largeItems: readonly (readonly [
  string,
  number,
  (item: Uint8Array) => v1.Encoded,
  Limited["read"],
])[] = [
  [
    "an entry to load",
    8_388_608,
    (item) => input({ case: "load", value: { after: 0, entries: [item] } }),
    v1.decodeCoreInput,
  ],
  [
    "an entry to store",
    8_388_608,
    (item) => output({ case: "toStore", value: { expectedHead: 0, entries: [item] } }),
    v1.decodeCoreOutput,
  ],
  [
    "compressed bytes, with the message around them",
    16_777_216 - 15,
    (deflate) =>
      v1.encodeServerMessage({
        kind: { case: "compressed", value: { size: 16_777_216, deflate } },
      }),
    v1.decodeServerMessage,
  ],
];

for (const [what, limit, write, read] of largeItems) {
  test(`${what} may have ${limit} bytes and not one more`, () => {
    const full = write(new Uint8Array(limit));
    assert.ok(full.ok, full.ok ? "" : `${full.refusal.reason} ${full.refusal.field}`);
    assert.ok(read(full.bytes).ok);
    assert.equal(write(new Uint8Array(limit + 1)).ok, false);
  });
}
