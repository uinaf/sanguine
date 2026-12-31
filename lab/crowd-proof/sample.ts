import { createHash } from "node:crypto";

import {
  type Agent,
  type AnswerOutcome,
  type Author,
  type EditContent,
  type Encoded,
  decodeEntry,
  encodeClientMessage,
  encodeEditContent,
  encodeEntry,
  encodeServerMessage,
} from "@sanguine.build/proto/v1";

import type { Evidence, Slot } from "./evidence.ts";

function bytes(result: Encoded) {
  if (!result.ok) {
    throw new Error(result.refusal.field);
  }

  return Buffer.from(result.bytes);
}

const initial = { x: 0, y: 0, writer: "seed" };

type Previous = typeof initial & { agent?: Agent | undefined };

type MoveOptions = {
  madeAt?: number;
  agent?: Agent | undefined;
  oldestOpenEdit?: number | undefined;
};

export function move(
  x: number,
  client = "a",
  number = 1,
  caller = client,
  previous: Previous = initial,
  options: MoveOptions = {},
) {
  const { madeAt = 0, agent, oldestOpenEdit = 1 } = options;
  const point = { x, y: 64 };
  const random = Buffer.alloc(16);
  random.writeUInt32BE(x);

  const content: EditContent = {
    madeAt,
    madeIn: "history",
    random,
    run: agent?.run ?? 0,
    countsIn: agent ? "history" : "",
    changes: [
      {
        seenUpTo: agent ? madeAt : 0,
        kind: { case: "setPoint", value: { objectId: "card", from: { parentId: "" }, point } },
      },
    ],
  };

  const digest = createHash("sha256")
    .update(bytes(encodeEditContent(content)))
    .digest();

  const edit = { ...content, clientId: client, number, digest };

  const send = bytes(
    encodeClientMessage({ oldestOpenEdit, kind: { case: "edit", value: edit } }),
  ).toString("hex");

  const answer = (outcome: AnswerOutcome) =>
    bytes(
      encodeServerMessage({
        kind: { case: "answer", value: { clientId: client, editNumber: number, outcome } },
      }),
    ).toString("hex");

  const writers: Array<Author> = [{ id: caller, agent }];

  if (
    previous.writer !== caller ||
    previous.agent?.run !== agent?.run ||
    previous.agent?.personId !== agent?.personId
  ) {
    writers.push({ id: previous.writer, agent: previous.agent });
  }

  const replaced = { x: previous.x, y: previous.y };

  const entry = bytes(
    encodeEntry({
      format: 5,
      writers,
      savedAt: 1000,
      kind: {
        case: "edit",
        value: {
          clientId: client,
          number,
          digest,
          oldestOpenEdit: Math.min(oldestOpenEdit, number),
          changes: [
            {
              kind: {
                case: "pointSet",
                value: { objectId: "card", point, replaced, replacedWriter: writers.length },
              },
            },
          ],
        },
      },
    }),
  ).toString("hex");

  return {
    intent: JSON.stringify([content.run, [["point", "card", "", x, 64]]]),
    send,
    answer,
    entry,
    index: { madeAt, random: random.toString("hex"), digest: digest.toString("hex") },
  };
}

export function empty(after = 0): Evidence {
  return {
    history: "history",
    seed: [{ objectId: "card", ...initial }],
    scheduled: 0,
    schedule: [],
    sealed: 0,
    events: [],
    after,
    head: after,
    entries: [],
    index: [],
  };
}

function predecessor(capture: Evidence): Previous {
  const last = capture.entries.at(-1);

  if (!last) {
    return initial;
  }

  const entry = decodeEntry(Buffer.from(last.bytes, "hex"));
  const author = entry.ok ? entry.value.writers[0] : undefined;

  if (!author) {
    throw new Error("missing previous author");
  }

  return { x: capture.entries.length, y: 64, writer: author.id, agent: author.agent };
}

type Options = { client?: string; number?: number; agent?: Agent; oldestOpenEdit?: number };

export function append(
  capture: Evidence,
  caller: string,
  group: Slot["group"],
  dueUs: number,
  delay: number,
  options: Options = {},
) {
  const ordinal = capture.entries.length + 1;
  const position = capture.after + ordinal;
  const agent = group === "agent" ? (options.agent ?? { run: 2, personId: "owner" }) : undefined;
  const madeAt = agent || capture.after ? position - 1 : 0;

  const edit = move(
    ordinal,
    options.client ?? caller,
    options.number ?? ordinal,
    caller,
    predecessor(capture),
    { madeAt, agent, oldestOpenEdit: options.oldestOpenEdit },
  );

  const id = String(ordinal);

  const slot: Slot = {
    id,
    caller,
    intent: edit.intent,
    group,
    dueUs,
    invokedUs: dueUs,
    path: agent ? "inside" : "wire",
    ...(agent ? { personId: agent.personId } : null),
  };

  const answer = edit.answer({ case: "saved", value: { position } });
  const base = capture.events.length;
  const atUs = dueUs + delay;
  capture.schedule.push(slot);
  capture.events.push(
    { kind: "send", seq: base + 1, atUs: dueUs + 1, caller, connection: caller, bytes: edit.send },
    { kind: "answer", seq: base + 2, atUs, connection: caller, bytes: answer },
    {
      kind: agent ? "return" : "receipt",
      seq: base + 3,
      atUs,
      connection: caller,
      bytes: answer,
      answer: base + 2,
    },
    { kind: "apply", seq: base + 4, atUs, observer: caller, position, bytes: edit.entry },
    { kind: "sdk", seq: base + 5, atUs, slot: id, outcome: "saved" },
  );
  capture.entries.push({ position, bytes: edit.entry });
  capture.index.push({ position, ...edit.index });
  capture.scheduled += 1;
  capture.head = position;
  capture.sealed = capture.events.length;

  return edit;
}
