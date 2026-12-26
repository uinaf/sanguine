import { largestName } from "@sanguine.build/core/inside";
import { once } from "node:events";
import { mkdtempSync, rmSync } from "node:fs";
import { createServer } from "node:http";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { DatabaseSync } from "node:sqlite";

import {
  type AnswerOutcome,
  type Change,
  encodeClientMessage,
  encodeEntry,
  encodeServerMessage,
  RefusalReason,
  type SavedEdit,
  type Value,
} from "@sanguine.build/proto/v1";
import { instance, number, object, parse, tuple } from "valibot";
import { expect, onTestFinished, test } from "vite-plus/test";
import { WebSocket, WebSocketServer } from "ws";

import { openWitness } from "../src/facts.ts";
import { openWire } from "../src/wire.ts";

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
  seenUpTo: 0,
  kind: {
    case: "setField",
    value: { objectId: "card", field: { name: "x", value: whole(value) } },
  },
});

const entryOf = (x: number, replaced: number, more: Partial<SavedEdit> = {}): Uint8Array =>
  bytesOf(
    encodeEntry({
      ...{ format: 4, writers: [{ id: "a" }], savedAt: 1 },
      kind: {
        case: "edit",
        value: {
          ...{ clientId, number: 1, digest, oldestOpenEdit: 1 },
          changes: [
            {
              kind: {
                case: "fieldSet",
                value: {
                  objectId: "card",
                  field: { name: "x", value: whole(x) },
                  ...{ replaced: whole(replaced), replacedWriter: 1 },
                },
              },
            },
          ],
          ...more,
        },
      },
    }),
  );

const edit = bytesOf(
  encodeClientMessage({
    oldestOpenEdit: 1,
    kind: {
      case: "edit",
      value: {
        clientId,
        number: 1,
        digest,
        changes: [setX(5)],
        run: 0,
        countsIn: "",
        ...largestName,
      },
    },
  }),
);

const secondTry = bytesOf(
  encodeClientMessage({
    oldestOpenEdit: 1,
    kind: {
      case: "edit",
      value: {
        clientId,
        number: 1,
        digest: new Uint8Array(32).fill(2),
        changes: [setX(9)],
        run: 0,
        countsIn: "",
        ...largestName,
      },
    },
  }),
);

const answerWith = (outcome: AnswerOutcome): Uint8Array =>
  bytesOf(
    encodeServerMessage({
      kind: { case: "answer", value: { clientId, editNumber: 1, outcome } },
    }),
  );

const savedAt = (position: number): Uint8Array =>
  answerWith({ case: "saved", value: { position } });

const entriesOf = (entry: Uint8Array): Uint8Array =>
  bytesOf(
    encodeServerMessage({ kind: { case: "entries", value: { after: 0, entries: [entry] } } }),
  );

const answer = savedAt(1);
const refusal = answerWith({ case: "refused", value: { reason: RefusalReason.numberReused } });

type Step = readonly [does: "left" | "arrived", message: Uint8Array, connection?: number];

function factsOf(steps: ReadonlyArray<Step>, rows: ReadonlyArray<Uint8Array>) {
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

  const ears = [witness.listen(), witness.listen()];

  for (const [does, message, connection = 0] of steps) {
    ears[connection]?.[does](message, clientId);
  }

  const { missing, changed, unseen, waiting, waitingInFile } = witness.facts();

  return { missing, changed, unseen, waiting, waitingInFile };
}

const good = entryOf(5, 3);
const otherDigest = entryOf(5, 3, { digest: new Uint8Array(32).fill(2) });
const otherClient = entryOf(5, 3, { clientId: "bo" });
const calm = { missing: [], changed: [], unseen: 0, waiting: 0, waitingInFile: 0 };

test.for([
  ["the same entry", [good], {}],
  ["no entry", [], { missing: ["ann/1"] }],
  ["another edit", [otherClient], { missing: ["ann/1"] }],
  ["the entry at another position", [otherClient, good], { missing: ["ann/1"] }],
  ["another digest", [otherDigest], { changed: ["ann/1"] }],
  ["other changes under the same digest", [entryOf(6, 3)], { changed: ["ann/1"] }],
] as const)("an edit that the panel saw leave, and the file has %s", ([, rows, wrong]) => {
  const steps: ReadonlyArray<Step> = [
    ["left", edit],
    ["arrived", answer],
  ];

  expect(factsOf(steps, rows)).toEqual({ ...calm, ...wrong });
});

test("an entry that a browser got must stay as it was, also what the server added", () => {
  const steps: ReadonlyArray<Step> = [["arrived", entriesOf(good)]];

  expect(factsOf(steps, [good])).toEqual(calm);
  expect(factsOf(steps, [entryOf(5, 4)])).toEqual({ ...calm, changed: ["ann/1"] });
});

test("without the edit and the entry, only the client, number and position are compared", () => {
  const steps: ReadonlyArray<Step> = [["arrived", answer]];

  expect(factsOf(steps, [entryOf(6, 3)])).toEqual({ ...calm, unseen: 1 });
  expect(factsOf(steps, [])).toEqual({ ...calm, missing: ["ann/1"], unseen: 1 });
  expect(factsOf([...steps, ["arrived", entriesOf(good)]], [good])).toEqual(calm);
});

test.for<[string, Uint8Array, object]>([
  ["another position", savedAt(2), { missing: ["ann/1"] }],
  ["other content", entriesOf(entryOf(6, 3)), { changed: ["ann/1"] }],
])("two confirmations cannot both hold when one names %s", ([, other, wrong]) => {
  const rows = [good, otherClient];

  for (const both of [
    [answer, other],
    [other, answer],
    [entriesOf(good), other],
    [other, entriesOf(good)],
  ]) {
    const steps = both.map((message): Step => ["arrived", message]);

    expect(factsOf([["left", edit], ...steps], rows)).toEqual({ ...calm, ...wrong });
  }
});

test.for<[string, ReadonlyArray<Step>]>([
  [
    "the panel saw only the entry",
    [
      ["arrived", entriesOf(good)],
      ["left", secondTry, 1],
      ["arrived", refusal, 1],
    ],
  ],
  [
    "the panel saw the edit",
    [
      ["left", edit],
      ["arrived", answer],
      ["left", secondTry, 1],
      ["arrived", refusal, 1],
    ],
  ],
  [
    "the first answer is late",
    [
      ["left", edit],
      ["left", secondTry, 1],
      ["arrived", answer],
      ["arrived", refusal, 1],
    ],
  ],
])("a device that was set back tries the number again, and %s", ([, steps]) => {
  expect(factsOf(steps, [good])).toEqual(calm);
  expect(factsOf(steps, [otherDigest])).toEqual({ ...calm, changed: ["ann/1"] });
});

test("a second try waits for its own answer, also when the first one is in the file", () => {
  const steps: ReadonlyArray<Step> = [
    ["left", edit],
    ["arrived", answer],
    ["left", secondTry, 1],
    ["arrived", entriesOf(good), 1],
  ];

  expect(factsOf(steps, [good])).toEqual({ ...calm, waiting: 1 });
  expect(factsOf([...steps, ["arrived", refusal, 1]], [good])).toEqual(calm);
  expect(factsOf([["left", edit]], [good])).toEqual({ ...calm, waiting: 1, waitingInFile: 1 });
});

const Address = object({ port: number() });

test("normal lets an answer through that was already on its way", { timeout: 30_000 }, async () => {
  const lab = new WebSocketServer({ host: "127.0.0.1", port: 0 });

  await once(lab, "listening");

  const wire = openWire(parse(Address, lab.address()).port, openWitness("").listen);
  const door = createServer().on("upgrade", wire.connect).listen(0, "127.0.0.1");

  await once(door, "listening");

  const joined = once(lab, "connection");
  const { port } = parse(Address, door.address());
  const browser = new WebSocket(`ws://127.0.0.1:${port}`);

  onTestFinished(() => {
    browser.terminate();
    lab.close();
    door.close();
  });
  await once(browser, "open");

  const [server] = parse(tuple([instance(WebSocket)]), await joined);
  const left = once(server, "message");

  wire.loseNext("answer");
  browser.send(edit);
  await left;
  wire.calmDown();

  const heard = once(browser, "message");

  server.send(answer);

  const [message] = parse(tuple([instance(Buffer)]), await heard);

  expect(new Uint8Array(message)).toEqual(answer);
});
