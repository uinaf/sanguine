import { mkdtempSync, rmSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { DatabaseSync } from "node:sqlite";

import {
  type Change,
  encodeClientMessage,
  encodeEntry,
  encodeServerMessage,
  type Entry,
  type Value,
} from "@sanguine.build/proto/v1";
import { expect, onTestFinished, test } from "vite-plus/test";

import { openWitness } from "../src/facts.ts";

const clientId = "ann";
const digest = new Uint8Array(32).fill(1);
const whole = (value: number): Value => ({ kind: { case: "whole", value } });

const bytesOf = (encoded: ReturnType<typeof encodeEntry>): Uint8Array => {
  if (!encoded.ok) {
    throw new Error(`the schema refuses this: ${encoded.refusal.reason}`);
  }

  return encoded.bytes;
};

const setX = (value: number): Change => ({
  kind: {
    case: "setField",
    value: { objectId: "card", field: { name: "x", value: whole(value) } },
  },
});

const entryOf = (x: number, replaced: number, more: Partial<Entry> = {}): Uint8Array =>
  bytesOf(
    encodeEntry({
      ...{ format: 1, author: { id: "a" }, clientId, editNumber: 1, digest },
      changes: [
        {
          kind: {
            case: "fieldSet",
            value: {
              objectId: "card",
              field: { name: "x", value: whole(x) },
              replaced: whole(replaced),
            },
          },
        },
      ],
      ...more,
    }),
  );

const edit = bytesOf(
  encodeClientMessage({
    oldestOpenEdit: 1,
    kind: { case: "edit", value: { clientId, number: 1, digest, changes: [setX(5)] } },
  }),
);

const answer = bytesOf(
  encodeServerMessage({
    kind: {
      case: "answer",
      value: { clientId, editNumber: 1, outcome: { case: "saved", value: { position: 1 } } },
    },
  }),
);

const entries = bytesOf(
  encodeServerMessage({ kind: { case: "entries", value: { after: 0, entries: [entryOf(5, 3)] } } }),
);

function factsOf(
  { left = [], arrived }: { left?: Array<Uint8Array>; arrived: Array<Uint8Array> },
  rows: ReadonlyArray<Uint8Array>,
) {
  const folder = mkdtempSync(join(tmpdir(), "sanguine-facts-"));

  onTestFinished(() => {
    rmSync(folder, { recursive: true });
  });

  const file = join(folder, "lab.db");
  const database = new DatabaseSync(file);
  const witness = openWitness(file);

  database.exec("CREATE TABLE entry (canvas TEXT, position INTEGER, entry BLOB) STRICT");

  for (const [index, row] of rows.entries()) {
    database.prepare("INSERT INTO entry VALUES ('lab', ?, ?)").run(index + 1, row);
  }

  database.close();

  for (const message of left) {
    witness.left(message);
  }

  for (const message of arrived) {
    witness.arrived(message, clientId);
  }

  const { missing, changed, unseen } = witness.facts();

  return { missing, changed, unseen };
}

const good = entryOf(5, 3);
const otherDigest = entryOf(5, 3, { digest: new Uint8Array(32).fill(2) });
const otherClient = entryOf(5, 3, { clientId: "bo" });
const calm = { missing: [], changed: [], unseen: 0 };

test.for([
  ["the same entry", [good], {}],
  ["no entry", [], { missing: ["ann/1"] }],
  ["another edit", [otherClient], { missing: ["ann/1"] }],
  ["the entry at another position", [otherClient, good], { missing: ["ann/1"] }],
  ["another digest", [otherDigest], { changed: ["ann/1"] }],
  ["other changes under the same digest", [entryOf(6, 3)], { changed: ["ann/1"] }],
] as const)("an edit that the panel saw leave, and the file has %s", ([, rows, wrong]) => {
  expect(factsOf({ left: [edit], arrived: [answer] }, rows)).toEqual({ ...calm, ...wrong });
});

test("an entry that a browser got must stay as it was, also what the server added", () => {
  const seen = { arrived: [answer, entries] };

  expect(factsOf(seen, [good])).toEqual(calm);
  expect(factsOf(seen, [entryOf(5, 4)])).toEqual({ ...calm, changed: ["ann/1"] });
});

test("an edit that the panel did not see leave is compared only by its number", () => {
  const seen = { arrived: [answer] };

  expect(factsOf(seen, [entryOf(6, 3)])).toEqual({ ...calm, unseen: 1 });
  expect(factsOf(seen, [])).toEqual({ ...calm, missing: ["ann/1"], unseen: 1 });
});

test("a second answer with another position does not hide the first one", () => {
  const later = bytesOf(
    encodeServerMessage({
      kind: {
        case: "answer",
        value: { clientId, editNumber: 1, outcome: { case: "saved", value: { position: 2 } } },
      },
    }),
  );

  expect(factsOf({ left: [edit], arrived: [answer, later] }, [otherClient, good])).toEqual({
    ...calm,
    missing: ["ann/1"],
  });
});
