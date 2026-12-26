import { join } from "node:path";

import { maxSize, RefusalReason } from "@sanguine.build/proto/v1";
import { expect, test } from "vite-plus/test";

import type { Field } from "../../../tools/schema/src/model.ts";
import { readProtocols } from "../../../tools/schema/src/protocol.ts";
import { encodeCoreOutput, maxItems, type Proposal, type SettledNumber } from "../gen/core.ts";
import { ask, type Core } from "../src/core.ts";
import {
  asks,
  brief,
  bytesOf,
  create,
  created,
  decide,
  digestOf,
  edit,
  entry,
  fieldSet,
  load,
  measure,
  type NamedObject,
  newCore,
  object,
  onePage,
  preview,
  read,
  readEntries,
  remove,
  set,
  saveAll,
  shownObjects,
  started,
  stored,
  undone,
  undoRun,
  view,
  type Whole,
} from "./words.ts";

const { internal, versions } = await readProtocols(join(import.meta.dirname, "../../.."));
const v1 = versions.find(({ version }) => version === "v1");
const messages = [internal, v1].flatMap((protocol) => protocol?.schema.messages ?? []);

function fieldOf(message: string, name: string): Field {
  const found = messages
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

const fitsOnePage = (whole: Whole): boolean =>
  encodeCoreOutput({ kind: { case: "view", value: onePage(whole) } }).ok;

function mostOfThisSizeInOnePage(make: (count: number) => Whole): number {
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

const wrongIn = (got: ReadonlyArray<NamedObject>, ids: ReadonlyArray<string>): Array<string> =>
  got.flatMap(({ id, type, fields }, at) => {
    const word = `${id} ${type} ${fields.length}`;

    return word === `${ids[at]} t${ids[at]} 0` ? [] : [word];
  });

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

function savedBy(clientId: string, number: number, position: number): Uint8Array {
  const { kind, ...rest } = entry("A1/x", "ann", [
    position === 1
      ? created("card", { x: position })
      : fieldSet("card", "x", position, position - 1, "ann"),
  ]);

  if (kind.case !== "edit") {
    throw new Error("the test made no edit");
  }

  return bytesOf({ ...rest, kind: { ...kind, value: { ...kind.value, clientId, number } } });
}

const cardAfter = (count: number): Whole => ({
  head: count,
  objects: [object("card", { x: [count, "ann"] })],
  ...{ deletedIds: [], clients: [], more: false },
});

const entriesInOneLoad = mostOf("Entries", "entries");

function loadUpTo(core: Core, log: ReadonlyArray<Uint8Array>, from: number, to: number): void {
  for (let at = from; at < to; at += entriesInOneLoad) {
    ask(core, load(at, ...log.slice(at, Math.min(at + entriesInOneLoad, to))));
  }
}

const deletedInOneEdit = 500;

test("deleted ids of 64 bytes, as many as fit in one page and 1 more", async () => {
  const core = await newCore();
  const length = longestOf("View", "deleted_ids");
  const idsOf = (count: number) => numbers(0, count).map((at) => wide(length, at));

  const make = (count: number, edits: number): Whole => ({
    head: edits,
    objects: [],
    deletedIds: idsOf(count),
    clients: [{ clientId: "A", floor: edits, settled: [savedAt(edits, edits)] }],
    more: false,
  });

  const most = mostOfThisSizeInOnePage((count) => make(count, 1));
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

    expect(whole).toEqual(make(count, edits));
    expect(fitsOnePage(whole)).toBe(count <= most);
  }
});

test("clients with an id of 64 bytes and 1 saved edit, as many as fit in one page and 1 more", async () => {
  const core = await newCore();
  const length = longestOf("ClientRecord", "client_id");

  const make = (count: number): Whole => ({
    ...cardAfter(count),
    clients: numbers(1, count).map((at) => ({
      ...{ clientId: wide(length, at), floor: 1, settled: [savedAt(lastNumber, at)] },
    })),
  });

  const most = mostOfThisSizeInOnePage(make);
  const log = numbers(1, most + 1).map((at) => savedBy(wide(length, at), lastNumber, at));
  let done = 0;

  for (const count of [most - 1, most, most + 1]) {
    loadUpTo(core, log, done, count);
    done = count;

    expect(unfit(core), `pages above the limit with ${count} clients`).toEqual([]);

    const { whole } = view(core, "confirmed");

    expect(whole.clients.length).toBe(count);
    expect(whole).toEqual(make(count));
    expect(fitsOnePage(whole)).toBe(count <= most);
  }
});

test("the newest 10,000 refusals stay, and a client goes with its last one", async () => {
  const core = await newCore();
  const ids = numbers(0, 10_300).map((at) => wide(5, at));

  inGroups(
    ids.map((id) => editOf(id, 1)),
    (group) => ask(core, decide(...group)),
  );

  const { clients } = view(core, "confirmed").whole;

  expect(clients).toEqual(
    ids.slice(300).map((clientId) => ({ clientId, floor: 1, settled: [refusedAt(1)] })),
  );
});

function settledOf(core: Core, clientId: string): ReadonlyArray<SettledNumber> | undefined {
  return view(core, "confirmed").whole.clients.find((each) => each.clientId === clientId)?.settled;
}

const refuseOnce = (core: Core, from: number, count: number): void =>
  inGroups(
    numbers(from, count).map((at) => editOf(wide(5, at), 1)),
    (group) => ask(core, decide(...group)),
  );

test("refusals below a new floor make room for others, and the saved answers stay", async () => {
  const core = await newCore();

  inGroups(
    numbers(1, 300).map((at) => editOf("A", at)),
    (group) => ask(core, decide(...group)),
  );
  refuseOnce(core, 0, 9700);
  expect(settledOf(core, "A")).toHaveLength(300);

  ask(core, decide(edit("A301/x", "ann", [create("card")], 301)));
  ask(core, stored(1));
  refuseOnce(core, 9700, 300);
  expect(settledOf(core, wide(5, 0)), "10,000 are left, so the oldest one stays").toEqual([
    refusedAt(1),
  ]);

  refuseOnce(core, 10_000, 1);
  expect(settledOf(core, wide(5, 0)), "one more pushes it out").toBeUndefined();
  expect(settledOf(core, wide(5, 1))).toEqual([refusedAt(1)]);
  expect(settledOf(core, "A")).toEqual([savedAt(301, 1)]);
});

test("the answer undone counts among the 10,000", async () => {
  const core = await newCore();

  ask(core, load(0, ...[started("R1/x", "bot 1/ann"), undone("R2/x", "ann", 1)].map(bytesOf)));
  expect(brief(core, decide(asks("B1/x", "ben", undoRun(1))))).toBe("B1 undone at 2");

  refuseOnce(core, 0, 9999);
  expect(settledOf(core, "B")).toHaveLength(1);
  refuseOnce(core, 9999, 1);
  expect(settledOf(core, "B")).toBeUndefined();
  expect(settledOf(core, wide(5, 0))).toEqual([refusedAt(1)]);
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

test("a client in front of another one, with as many saved edits as fit in one page and 1 more", async () => {
  const core = await newCore();
  const first = 2 ** 21;

  const make = (count: number): Whole => ({
    ...cardAfter(count + 3),
    clients: [
      {
        ...{ clientId: "A", floor: 1 },
        settled: numbers(0, count).map((at) => savedAt(first + at, at + 4)),
      },
      { clientId: "B", floor: 1, settled: numbers(0, 3).map((at) => savedAt(first + at, at + 1)) },
    ],
  });

  const most = mostOfThisSizeInOnePage(make);

  const log = numbers(1, most + 4).map((at) =>
    at <= 3 ? savedBy("B", first + at - 1, at) : savedBy("A", first + at - 4, at),
  );

  let done = 0;

  for (const count of [most - 1, most, most + 1]) {
    loadUpTo(core, log, done, count + 3);
    done = count + 3;

    expect(countNumbers(core, 5)).toEqual({ ended: true, counts: { A: count, B: 3 } });

    const { whole } = view(core, "confirmed");

    expect(whole).toEqual(make(count));
    expect(fitsOnePage(whole)).toBe(count <= most);
  }
});

test("a client with as many saved edits as fit in one page, and 1 more", async () => {
  const core = await newCore();
  const first = 2 ** 49;

  const make = (count: number): Whole => ({
    ...cardAfter(count),
    clients: [
      {
        ...{ clientId: "A", floor: 1 },
        settled: numbers(1, count).map((at) => savedAt(first + at, at)),
      },
    ],
  });

  const most = mostOfThisSizeInOnePage(make);

  const log = numbers(1, most + 1).map((at) => savedBy("A", first + at, at));

  let done = 0;

  for (const count of [most - 1, most, most + 1]) {
    loadUpTo(core, log, done, count);
    done = count;

    expect(unfit(core), `pages above the limit with ${count} saved edits`).toEqual([]);

    const { whole } = view(core, "confirmed");

    expect(whole).toEqual(make(count));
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
    expect(whole?.fields.filter(({ writer }) => writer === "bot").length).toBe(count);
    expect(whole?.fields).toEqual(
      own.map((name, at) => ({
        name,
        value: { kind: { case: "whole", value: at + 1 } },
        writer: "bot",
      })),
    );

    const more = brief(core, decide(edit("A3/x", "ann", [set(id, names[count] ?? "", 0)])));

    expect(more).toBe(count < most ? "1 to store after 2" : "A3 refused objectTooLarge");
  }
});

test("a preview with as many open edits of 1 change as one input can hold", async () => {
  const core = await newCore();
  const most = maxItems.coreInput / 2;
  const ids = numbers(1, most + 1).map((at) => wide(5, at));
  const all = ids.map((id, at) => edit(`A${at + 1}/x`, "ann", [create(id, {}, `t${id}`)]));

  for (const count of [most - 1, most]) {
    ask(core, preview(...all.slice(0, count)));

    const seen = shownObjects(core);

    expect(seen.length).toBe(count);
    expect(wrongIn(seen, ids)).toEqual([]);
  }

  expect(() => ask(core, preview(...all))).toThrow("the schema refuses this input: too_many");
});

test("as many objects as 256 edits in one input can make, and 1 more", async () => {
  const most = maxItems.coreInput - groupLimit;
  const ids = numbers(0, most + 1).map((at) => wide(6, at));

  const editsOf = (count: number): Array<Proposal> =>
    numbers(0, groupLimit).map((at) =>
      edit(
        `A${at + 1}/x`,
        "ann",
        ids
          .slice(Math.floor((at * count) / groupLimit), Math.floor(((at + 1) * count) / groupLimit))
          .map((id) => create(id, {}, `t${id}`)),
      ),
    );

  const core = await newCore();

  expect(() => ask(core, decide(...editsOf(most + 1)))).toThrow(
    "the schema refuses this input: too_many",
  );
  saveAll(core, ...editsOf(most));

  const before = view(core, "confirmed").whole.objects;

  expect(before.length).toBe(most);
  expect(wrongIn(before, ids)).toEqual([]);
  save(core, edit("B1/x", "ann", [create(wide(6, most), {}, `t${wide(6, most)}`)]));

  const after = view(core, "confirmed").whole.objects;

  expect(after.length).toBe(most + 1);
  expect(wrongIn(after, ids)).toEqual([]);
});

const bytes = (length: number, last: number) => new Uint8Array(length).with(length - 1, last);

test("a bytes value may be as long as the limit, and keeps every byte", async () => {
  const most = longestOf("Value", "data");

  for (const length of [most - 1, most]) {
    const core = await newCore();
    const [before, after] = [bytes(length, 1), bytes(length, 2)];

    save(core, edit("A1/x", "ann", [create("card", { d: before })]));

    const said = ask(core, decide(edit("A2/x", "ann", [set("card", "d", after)])));
    const entries = said.case === "toStore" ? readEntries(said.value.entries) : [];

    ask(core, stored(2));

    const kept = view(core, "confirmed").whole.objects[0]?.fields[0]?.value.kind;

    expect(kept?.case === "data" ? kept.value.length : kept).toBe(length);
    expect(kept).toEqual({ case: "data", value: after });
    expect(entries).toEqual([entry("A2/x", "ann", [fieldSet("card", "d", after, before, "ann")])]);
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

const longestData = longestOf("Value", "data");

const filledWithData = {
  a: bytes(longestData, 1),
  b: bytes(longestData, 1),
  c: bytes(longestData, 1),
};

const roomAfter = (longest: number, nameBytes: number): number =>
  maxSize.canvasObject -
  (512 + "card".length + "card".length) -
  3 * (256 + 1 + longest) -
  (256 + nameBytes);

const roomInName = roomAfter(longestText, longestOf("Field", "name"));

const answersAroundTheLimit = async (
  room: number,
  write: (last: string) => Array<Proposal>,
): Promise<Array<string>> => {
  const answers = [];

  for (const length of [room - 1, room, room + 1]) {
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
  const answers = await answersAroundTheLimit(roomInName, (last) => [
    edit("A1/x", "ann", [create("card", { ...filled, [longestName]: last })]),
  ]);

  expect(answers).toEqual([
    "1 to store after 0",
    "1 to store after 0",
    "A1 refused objectTooLarge",
  ]);
});

test("a field that is added later counts its name in bytes", async () => {
  const answers = await answersAroundTheLimit(roomInName, (last) => [
    edit("A1/x", "ann", [create("card", filled)]),
    edit("A2/x", "ann", [set("card", longestName, last)]),
  ]);

  expect(answers).toEqual([
    "1 to store after 1",
    "1 to store after 1",
    "A2 refused objectTooLarge",
  ]);
});

test("bytes values as long as the limit count whole", async () => {
  const answers = await answersAroundTheLimit(roomAfter(longestData, 1), (last) => [
    edit("A1/x", "ann", [create("card", { ...filledWithData, d: last })]),
  ]);

  expect(answers).toEqual([
    "1 to store after 0",
    "1 to store after 0",
    "A1 refused objectTooLarge",
  ]);
});
