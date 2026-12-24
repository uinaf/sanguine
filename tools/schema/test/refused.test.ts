import { readFile } from "node:fs/promises";
import { join, resolve } from "node:path";
import { deflateRawSync } from "node:zlib";
import { expect, test } from "vite-plus/test";
import { decodeEdit, encodeEdit, encodeServerMessage, maxBytes } from "../../../proto/gen/v1.ts";
import { openServerMessage } from "../../../proto/ts/open-v1.ts";
import type { Encoded } from "../../../proto/ts/wire.ts";
import { readSchema } from "../src/model.ts";
import { loadBlood } from "./blood.ts";

const root = resolve(import.meta.dirname, "../../..");
const schema = readSchema(await readFile(join(root, "proto/v1/sanguine.proto"), "utf8"));
const blood = await loadBlood(schema);

const written = (result: Encoded): Uint8Array => {
  if (!result.ok) {
    throw new Error(`the test made a wrong message: ${result.refusal.field}`);
  }

  return result.bytes;
};

const joined = (...parts: ReadonlyArray<Uint8Array>): Uint8Array =>
  new Uint8Array(Buffer.concat(parts));

const edit = written(
  encodeEdit({
    clientId: "c1",
    number: 1,
    digest: new Uint8Array(32).fill(7),
    changes: [{ kind: { case: "delete", value: { objectId: "o1" } } }],
  }),
);

const UNKNOWN_FIELD_OF_ONE_MEBIBYTE = Uint8Array.of(0x7a, 0x80, 0x80, 0x40);

const edits: ReadonlyArray<readonly [string, Uint8Array, string]> = [
  ["a whole edit", edit, "it is read"],
  ["an edit without its last byte", edit.subarray(0, -1), "cut_short"],
  ["an edit with two client ids", joined(edit, edit.subarray(0, 4)), "duplicate"],
  [
    "an edit with a mebibyte too much",
    joined(edit, UNKNOWN_FIELD_OF_ONE_MEBIBYTE, new Uint8Array(2 ** 20)),
    "message_too_large",
  ],
];

for (const [what, bytes, answer] of edits) {
  test(`TypeScript reads or refuses ${what}`, () => {
    const read = decodeEdit(bytes);

    expect(read.ok ? "it is read" : read.refusal.reason).toBe(answer);
  });

  test(`Blood reads or refuses ${what}`, () => {
    const read = blood.recode("Edit", bytes);

    expect(read.kind === "unreadable" ? read.reason : "it is read").toBe(answer);
  });
}

const plain = written(encodeServerMessage({ kind: { case: "reconnect", value: { reason: 1 } } }));

const compressed = (deflate: Uint8Array): Uint8Array =>
  written(
    encodeServerMessage({ kind: { case: "compressed", value: { size: plain.length, deflate } } }),
  );

const streams: ReadonlyArray<readonly [string, Uint8Array, string]> = [
  ["a whole stream", deflateRawSync(plain), "it is read"],
  ["a stream without its last byte", deflateRawSync(plain).subarray(0, -1), "bad_deflate"],
  [
    "a stream that holds more than it says",
    deflateRawSync(joined(plain, new Uint8Array(maxBytes.serverMessage))),
    "wrong_size",
  ],
];

for (const [what, deflate, answer] of streams) {
  test(`unpacking reads or refuses ${what}`, async () => {
    const opened = await openServerMessage(compressed(deflate));

    expect(opened.ok ? "it is read" : opened.refusal.reason).toBe(answer);
  });
}
