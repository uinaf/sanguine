import { ask } from "@sanguine.build/core";
import { decodeServerMessage } from "@sanguine.build/proto/v1";
import { expect, test } from "vite-plus/test";

import {
  asks,
  create,
  edit,
  newCore,
  remove,
  seenUpTo,
  set,
  startRun,
  undoRun,
  view,
} from "../../core/test/words.ts";
import { pieceBytes } from "../src/budget.ts";
import { hears, joined, openWorld, type World } from "./harness.ts";

const secret = "a secret";
const long = secret.repeat(Math.ceil((2 * pieceBytes) / secret.length));

async function readerOf(world: World, clientId: string) {
  const messages: Array<Uint8Array> = [];

  const rooms: World["rooms"] = {
    ...world.rooms,
    join: (canvas, peer) =>
      world.rooms.join(canvas, {
        ...peer,
        send: (bytes) => {
          messages.push(new Uint8Array(bytes));
          peer.send(bytes);
        },
      }),
  };

  const tab = await joined({ ...world, rooms }, clientId);

  return { tab, messages };
}

function entriesIn(messages: ReadonlyArray<Uint8Array>): ReadonlyArray<Uint8Array> {
  return messages.flatMap((bytes) => {
    const message = decodeServerMessage(bytes);

    if (!message.ok || message.value.kind.case === "part") {
      return expect.fail("a whole message, without parts");
    }

    return message.value.kind.case === "entries" ? message.value.kind.value.entries : [];
  });
}

async function read(entries: ReadonlyArray<Uint8Array>) {
  const core = await newCore();

  ask(core, { case: "load", value: { after: 0, entries } });

  return view(core, "confirmed").whole;
}

test("what is in a hidden object goes to no reader, and every other entry goes as it is", async () => {
  const hidden = new Set<string>();
  const here = openWorld({ hidden: () => hidden });
  const ann = await joined(here, "A");
  const agent = await joined(here, "B", { author: "planner for ann" });

  ann.edit(edit("A1/x", "ann", [create("card", { text: secret }), create("other", { text: "b" })]));
  ann.edit(edit("A2/x", "ann", [create("large", { text: long, flag: true })]));
  ann.edit(edit("A3/x", "ann", [create("gone", { text: secret, size: 77 })]));
  await hears(ann, "A3 saved");
  agent.edit(asks("B1/x", "planner 0/ann", startRun()));
  await hears(agent, "B1 saved");
  agent.edit(seenUpTo(4, edit("B2/x", "planner 4/ann", [set("card", "text", `${secret} again`)])));
  await hears(agent, "B2 saved");
  ann.edit(asks("A4/x", "ann", undoRun(4)));
  ann.edit(edit("A5/x", "ann", [remove("gone"), set("other", "text", "c")]));
  await hears(ann, "A5 saved");

  const saved = here.batches.flatMap(({ entries }) => entries);
  const before = await read(saved);

  ["card", "large", "gone"].forEach((id) => hidden.add(id));
  await here.rooms.reopen("canvas");

  const { tab, messages } = await readerOf(here, "C");

  await hears(tab, `entry ${saved.length} is A5`);
  expect(Buffer.concat(messages).includes(secret)).toBe(false);
  expect(Buffer.concat(saved).includes(secret), "the journal keeps it").toBe(true);

  const after = await read(entriesIn(messages));

  const blanked = before.objects.map((object) => ({
    ...object,
    fields: object.fields.map((field) => {
      const { kind } = field.value;

      if (!hidden.has(object.id)) {
        return field;
      }

      return kind.case === "flag"
        ? { ...field, value: { kind: { ...kind, value: false } } }
        : { ...field, value: { kind: { case: "text", value: "" } } };
    }),
  }));

  expect(after).toEqual({ ...before, objects: blanked });
});

test("somebody who comes back from an earlier position gets it blank too", async () => {
  const here = openWorld({ hidden: () => new Set(["card"]) });
  const ann = await joined(here, "A");
  const { tab, messages } = await readerOf(here, "C");

  ann.edit(edit("A1/x", "ann", [create("card", { text: secret })]));
  await hears(tab, "entry 1 is A1");
  expect(Buffer.concat(messages).includes(secret), "live").toBe(false);
});

test("an undo that brings a deleted hidden object back sends it blank", async () => {
  const here = openWorld({ hidden: () => new Set(["card"]) });
  const ann = await joined(here, "A");
  const agent = await joined(here, "B", { author: "planner for ann" });
  const { tab, messages } = await readerOf(here, "C");

  ann.edit(edit("A1/x", "ann", [create("card", { text: secret }), create("other", { text: "b" })]));
  await hears(ann, "A1 saved");
  agent.edit(asks("B1/x", "planner 0/ann", startRun()));
  await hears(agent, "B1 saved");
  agent.edit(seenUpTo(2, edit("B2/x", "planner 2/ann", [remove("card"), remove("other")])));
  await hears(agent, "B2 saved");
  ann.edit(asks("A2/x", "ann", undoRun(2)));
  await hears(tab, "entry 4 is A2");

  const late = await readerOf(here, "D");

  await hears(late.tab, "entry 4 is A2");

  for (const sent of [messages, late.messages]) {
    expect(Buffer.concat(sent).includes(secret)).toBe(false);
    expect((await read(entriesIn(sent))).objects.map(({ id }) => id).toSorted()).toEqual([
      "card",
      "other",
    ]);
  }
});
