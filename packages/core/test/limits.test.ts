import { join } from "node:path";

import { maxSize, RefusalReason } from "@sanguine.build/proto/v1";
import { expect, test } from "vite-plus/test";

import type { Field } from "../../../tools/schema/src/model.ts";
import { readProtocols } from "../../../tools/schema/src/protocol.ts";
import {
  type ClientRecord,
  encodeCoreOutput,
  maxItems,
  type Proposal,
  type SettledNumber,
  type View,
} from "../gen/core.ts";
import { ask, type Core } from "../src/core.ts";
import {
  brief,
  create,
  decide,
  digestOf,
  edit,
  fieldSet,
  measure,
  newCore,
  preview,
  read,
  readEntries,
  remove,
  set,
  shown,
  stored,
  view,
} from "./words.ts";

const { internal } = await readProtocols(join(import.meta.dirname, "../../.."));

function fieldOf(message: string, name: string): Field {
  const found = internal?.schema.messages
    .find((each) => each.name === message)
    ?.fields.find((each) => each.name === name);

  if (found === undefined) {
    throw new Error(`the schema has no ${message}.${name}`);
  }

  return found;
}

function longestOf(message: string, name: string): number {
  const { type } = fieldOf(message, name);

  if (type.kind !== "text" && type.kind !== "bytes") {
    throw new Error(`${message}.${name} has no length`);
  }

  return type.maxBytes;
}

function mostOf(message: string, name: string): number {
  const { maxCount } = fieldOf(message, name);

  if (maxCount === undefined) {
    throw new Error(`${message}.${name} is no list`);
  }

  return maxCount;
}

const groupLimit = mostOf("Decide", "proposals");

const lastNumber = Number.MAX_SAFE_INTEGER;

const numbers = (from: number, count: number): Array<number> =>
  Array.from({ length: count }, (_, at) => from + at);

const wide = (length: number, at: number): string => String(at).padStart(length, "0");

const fitsOnePage = (whole: View): boolean =>
  encodeCoreOutput({ kind: { case: "view", value: whole } }).ok;

function mostInOnePage(make: (count: number) => View): number {
  let fits = 0;
  let tooMany = 1024;

  while (fitsOnePage(make(tooMany))) {
    fits = tooMany;
    tooMany *= 2;
  }

  while (tooMany - fits > 1) {
    const middle = Math.floor((fits + tooMany) / 2);

    if (fitsOnePage(make(middle))) {
      fits = middle;
    } else {
      tooMany = middle;
    }
  }

  return fits;
}

const unfit = (core: Core): Array<string> =>
  measure(core, "confirmed").filter((page) => page !== "fits");

function save(core: Core, ...proposals: ReadonlyArray<Proposal>): void {
  const output = ask(core, decide(...proposals));

  if (output.case !== "toStore") {
    throw new Error("the core saved nothing");
  }

  ask(core, stored(output.value.expectedHead + output.value.entries.length));
}

const savedAt = (number: number, position: number): SettledNumber => ({
  number,
  digest: digestOf("x"),
  outcome: { case: "saved", value: { position } },
});

const refusedAt = (number: number): SettledNumber => ({
  number,
  digest: digestOf("x"),
  outcome: { case: "refused", value: { reason: RefusalReason.noChanges } },
});

const editOf = (clientId: string, number: number, oldestOpenEdit = 1): Proposal => {
  const { edit: asked, ...rest } = edit("A1/x", "ann", []);

  return { ...rest, oldestOpenEdit, edit: { ...asked, clientId, number } };
};

function inGroups(proposals: ReadonlyArray<Proposal>, send: (group: Array<Proposal>) => void) {
  for (let from = 0; from < proposals.length; from += groupLimit) {
    send(proposals.slice(from, from + groupLimit));
  }
}

const deletedInOneEdit = 1000;

test("the longest deleted ids, as many as one page can hold and 1 more", async () => {
  const core = await newCore();
  const length = longestOf("View", "deleted_ids");
  const idsOf = (count: number) => numbers(0, count).map((at) => wide(length, at));

  const most = mostInOnePage((count) => ({
    head: 1,
    objects: [],
    deletedIds: idsOf(count),
    clients: [{ clientId: "A", floor: 1, settled: [savedAt(1, 1)] }],
    more: false,
  }));

  let edits = 0;

  const drop = (ids: ReadonlyArray<string>): void => {
    edits += 1;
    save(
      core,
      edit(
        `A${edits}/x`,
        "ann",
        ids.flatMap((id) => [create(id), remove(id)]),
        edits,
      ),
    );
  };

  const ids = idsOf(most + 1);

  for (let from = 0; from < most - 1; from += deletedInOneEdit) {
    drop(ids.slice(from, Math.min(from + deletedInOneEdit, most - 1)));
  }

  for (const count of [most - 1, most, most + 1]) {
    if (count >= most) {
      drop(ids.slice(count - 1, count));
    }

    expect(unfit(core), `pages above the limit with ${count} ids`).toEqual([]);

    const { whole } = view(core, "confirmed");

    expect(whole.deletedIds).toEqual(ids.slice(0, count));
    expect(fitsOnePage(whole)).toBe(count <= most);
  }
});

test("the largest records of clients, as many as one page can hold and 1 more", async () => {
  const core = await newCore();
  const length = longestOf("ClientRecord", "client_id");

  const recordsOf = (count: number): Array<ClientRecord> =>
    numbers(0, count).map((at) => ({
      clientId: wide(length, at),
      floor: lastNumber,
      settled: [refusedAt(lastNumber)],
    }));

  const make = (count: number): View => ({
    head: 0,
    objects: [],
    deletedIds: [],
    clients: recordsOf(count),
    more: false,
  });

  const most = mostInOnePage(make);
  const records = recordsOf(most + 1);
  let done = 0;

  for (const count of [most - 1, most, most + 1]) {
    inGroups(
      records.slice(done, count).map(({ clientId }) => editOf(clientId, lastNumber, lastNumber)),
      (group) => ask(core, decide(...group)),
    );
    done = count;

    expect(unfit(core), `pages above the limit with ${count} clients`).toEqual([]);

    const { whole } = view(core, "confirmed");

    expect(whole.clients.length).toBe(count);
    expect(whole).toEqual(make(count));
    expect(fitsOnePage(whole)).toBe(count <= most);
  }
});

function countNumbers(
  core: Core,
  most: number,
): { ended: boolean; counts: Record<string, number> } {
  const counts: Record<string, number> = {};

  for (let page = 0; page < most; page += 1) {
    const output = ask(core, read("confirmed", page));

    if (output.case !== "view") {
      throw new Error(`the core gave ${output.case} and not page ${page}`);
    }

    for (const { clientId, settled } of output.value.clients) {
      counts[clientId] = (counts[clientId] ?? 0) + settled.length;
    }

    if (!output.value.more) {
      return { ended: true, counts };
    }
  }

  return { ended: false, counts };
}

test("a client in front of another one, with as many settled numbers as one page can hold and 1 more", async () => {
  const core = await newCore();
  const first = 2 ** 21;

  const recordsOf = (count: number): Array<ClientRecord> => [
    { clientId: "A", floor: 1, settled: numbers(first, count).map((number) => refusedAt(number)) },
    { clientId: "B", floor: 1, settled: numbers(first, 3).map((number) => refusedAt(number)) },
  ];

  const most = mostInOnePage((count) => ({
    head: 0,
    objects: [],
    deletedIds: [],
    clients: recordsOf(count),
    more: false,
  }));

  const settle = (clientId: string, from: number, count: number): void => {
    inGroups(
      numbers(from, count).map((number) => editOf(clientId, number)),
      (group) => ask(core, decide(...group)),
    );
  };

  settle("B", first, 3);
  settle("A", first, most - 2);

  for (const count of [most - 1, most, most + 1]) {
    settle("A", first + count - 1, 1);

    expect(countNumbers(core, 5)).toEqual({ ended: true, counts: { A: count, B: 3 } });

    const { whole } = view(core, "confirmed");

    expect(whole.clients.map(({ settled }) => settled.map(({ number }) => number))).toEqual([
      numbers(first, count),
      numbers(first, 3),
    ]);
    expect(fitsOnePage(whole)).toBe(count <= most);
  }
});

test("each field of an object with as many fields as it can have is found again", async () => {
  const most = mostOf("CanvasObject", "fields");
  const names = numbers(0, most + 1).map((code) => String.fromCodePoint(code));

  for (const count of [most - 1, most]) {
    const core = await newCore();
    const own = names.slice(0, count);
    const id = "o";

    save(
      core,
      edit("A1/x", "ann", [create(id, Object.fromEntries(own.map((name) => [name, 0])), "t")]),
      edit(
        "A2/x",
        "bot",
        own.map((name, at) => set(id, name, at + 1)),
      ),
    );

    const [whole] = view(core, "confirmed").whole.objects;

    expect(whole?.fields.length).toBe(count);
    expect(whole?.fields.filter(({ writer }) => writer.id === "bot").length).toBe(count);
    expect(whole?.fields).toEqual(
      own.map((name, at) => ({
        name,
        value: { kind: { case: "whole", value: at + 1 } },
        writer: { id: "bot" },
      })),
    );

    const more = brief(core, decide(edit("A3/x", "ann", [set(id, names[count] ?? "", 0)])));

    expect(more).toBe(count < most ? "1 to store after 2" : "A3 refused objectTooLarge");
  }
});

test("a preview with as many open edits as one input can hold", async () => {
  const core = await newCore();
  const most = maxItems.coreInput / 2;
  const all = numbers(1, most + 1).map((at) => edit(`A${at}/x`, "ann", [create(`o${at}`)]));

  for (const count of [most - 1, most]) {
    ask(core, preview(...all.slice(0, count)));
    expect(Object.keys(shown(core)).length).toBe(count);
  }

  expect(() => ask(core, preview(...all))).toThrow("the schema refuses this input: too_many");
});

test("as many objects as one input can make, and 1 more", async () => {
  const most = maxItems.coreInput - groupLimit;
  const ids = numbers(0, most + 1).map((at) => wide(6, at));

  const editsOf = (count: number): Array<Proposal> =>
    numbers(0, groupLimit).map((at) =>
      edit(
        `A${at + 1}/x`,
        "ann",
        ids
          .slice(Math.floor((at * count) / groupLimit), Math.floor(((at + 1) * count) / groupLimit))
          .map((id) => create(id)),
      ),
    );

  const core = await newCore();

  expect(() => ask(core, decide(...editsOf(most + 1)))).toThrow(
    "the schema refuses this input: too_many",
  );
  save(core, ...editsOf(most));

  const objectsOf = () => view(core, "confirmed").whole.objects.map(({ id }) => id);

  expect(objectsOf().length).toBe(most);
  expect(objectsOf()).toEqual(ids.slice(0, most));
  save(core, edit("B1/x", "ann", [create(wide(6, most))]));
  expect(objectsOf()).toEqual(ids);
});

const bytes = (length: number, last: number) => new Uint8Array(length).with(length - 1, last);

test("a bytes value may be as long as the limit, and keeps every byte", async () => {
  const most = longestOf("Value", "data");

  for (const length of [most - 1, most]) {
    const core = await newCore();
    const [before, after] = [bytes(length, 1), bytes(length, 2)];

    save(core, edit("A1/x", "ann", [create("card", { d: before })]));

    const said = ask(core, decide(edit("A2/x", "ann", [set("card", "d", after)])));
    const [entry] = said.case === "toStore" ? readEntries(said.value.entries) : [];
    const [change] = entry?.changes ?? [];

    ask(core, stored(2));

    const kept = view(core, "confirmed").whole.objects[0]?.fields[0]?.value.kind;

    expect(kept?.case === "data" ? kept.value.length : kept).toBe(length);
    expect(kept).toEqual({ case: "data", value: after });
    expect(change?.kind).toEqual(fieldSet("card", "d", after, before, "ann").kind);
  }

  const core = await newCore();

  expect(() =>
    ask(core, decide(edit("A1/x", "ann", [create("card", { d: bytes(most + 1, 1) })]))),
  ).toThrow("the schema refuses this input: too_long");
});

const longestName = "\u00e9".repeat(longestOf("Field", "name") / 2);
const longestText = longestOf("Value", "text");

const filled = {
  a: "a".repeat(longestText),
  b: "b".repeat(longestText),
  c: "c".repeat(longestText),
};

const roomInName =
  maxSize.canvasObject -
  (256 + "card".length + "card".length) -
  3 * (256 + 1 + longestText) -
  (256 + longestOf("Field", "name"));

const answersAroundTheLimit = async (
  write: (last: string) => Array<Proposal>,
): Promise<Array<string>> => {
  const answers = [];

  for (const length of [roomInName - 1, roomInName, roomInName + 1]) {
    const core = await newCore();
    const [last, ...before] = write("d".repeat(length)).toReversed();

    if (before.length > 0) {
      save(core, ...before);
    }

    answers.push(last === undefined ? "nothing" : brief(core, decide(last)));
  }

  return answers;
};

test("a new object counts its field names in bytes", async () => {
  const answers = await answersAroundTheLimit((last) => [
    edit("A1/x", "ann", [create("card", { ...filled, [longestName]: last })]),
  ]);

  expect(answers).toEqual([
    "1 to store after 0",
    "1 to store after 0",
    "A1 refused objectTooLarge",
  ]);
});

test("a field that is added later counts its name in bytes", async () => {
  const answers = await answersAroundTheLimit((last) => [
    edit("A1/x", "ann", [create("card", filled)]),
    edit("A2/x", "ann", [set("card", longestName, last)]),
  ]);

  expect(answers).toEqual([
    "1 to store after 1",
    "1 to store after 1",
    "A2 refused objectTooLarge",
  ]);
});
