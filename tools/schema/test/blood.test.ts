import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import { resolve } from "node:path";
import { test } from "vite-plus/test";
import { isDeepStrictEqual } from "node:util";
import protobuf from "protobufjs";
import {
  type Change,
  type ClientMessage,
  type CoreInput,
  type Edit,
  type Encoded,
  encodeClientMessage,
  encodeCoreInput,
  encodeEdit,
  encodeEditContent,
  encodeEntry,
  type Entry,
  itemsInCoreInput,
  maxBytes,
  maxItems,
} from "../../../proto/gen/v1.ts";
import { readSchema } from "../src/model.ts";
import { type Answer, loadBlood, nameFields, packed } from "./blood.ts";
import { deletion, fullEntries } from "./entries.ts";
import { emptySize, largeItems, limited, overLimit, pad } from "./limited.ts";
import { below, pick, type Random, seeded } from "./random.ts";
import { listsOf, wrapped } from "./lists.ts";
import { rootOf, roots } from "./roots.ts";
import {
  editOf,
  edits,
  groupOf,
  heaviest,
  inputOf,
  longTexts,
  mostItems,
  times,
  unluckyTexts,
} from "./shapes.ts";
import { spoiledMessage } from "./spoil.ts";
import { makeMessage, messageOf, places, plainOf } from "./values.ts";

const source = readFileSync(
  resolve(import.meta.dirname, "../../../proto/v1/sanguine.proto"),
  "utf8",
);

const schema = readSchema(source);
const other = protobuf.parse(source, new protobuf.Root()).root;
const blood = await loadBlood(schema);
const scale = Number(process.env["SCHEMA_FUZZ_SCALE"] ?? 1);
const seed = Number(process.env["SCHEMA_FUZZ_SEED"] ?? 23);

const SLOW = { timeout: 60_000 * scale };

const short = (answer: Answer): string =>
  answer.kind === "value"
    ? `${Buffer.from(answer.bytes).toString("hex").slice(0, 200)} ${answer.about.slice(0, 200)}`
    : JSON.stringify(answer);

const same = (blood: Answer, typescript: Answer, what: string): void => {
  if (isDeepStrictEqual(blood, typescript)) {
    return;
  }

  assert.fail(`${what}\n  Blood:      ${short(blood)}\n  TypeScript: ${short(typescript)}`);
};

const written = (result: Encoded, about: string): Answer =>
  result.ok
    ? { kind: "value", bytes: result.bytes, about }
    : { kind: "unwritable", ...result.refusal };

const expected = (name: string, data: Uint8Array): Answer => {
  const result = rootOf(name).recode(data);

  if (!result.ok) {
    return { kind: "unreadable", ...result.refusal };
  }

  const flags = `${result.hasUnknown ? "u" : "-"}${result.hasUnknownKind ? "k" : "-"}`;

  return written(result.again, flags + nameFields(schema, messageOf(schema, name), result.value));
};

const compare = (name: string, data: Uint8Array): Answer => {
  const answer = blood.recode(name, data);
  const wanted = expected(name, data);
  const shown = data.length > 200 ? `${data.length} bytes` : Buffer.from(data).toString("hex");
  same(answer, wanted, `${name} ${shown}`);

  return answer;
};

const newerField = (random: Random): Uint8Array =>
  pick(random, [
    Uint8Array.of(0xf8, 0x07, below(random, 128)),
    Uint8Array.of(0xfa, 0x07, 2, 1, 2),
    Uint8Array.of(0xfd, 0x07, 1, 2, 3, 4),
    Uint8Array.of(0xf9, 0x07, 1, 2, 3, 4, 5, 6, 7, 8),
    Uint8Array.of(0xf0, 0x01, 1),
  ]);

const damaged = (data: Uint8Array, random: Random): Uint8Array => {
  let current = data;

  for (let count = below(random, 3); count >= 0; count -= 1) {
    const at = below(random, current.length + 1);
    const to = Math.min(current.length, at + below(random, 12));
    const head = current.subarray(0, at);

    const insert = pick<() => Uint8Array>(random, [
      () => Uint8Array.of(below(random, 256), ...current.subarray(at + 1)),
      () => Uint8Array.of(below(random, 256), ...current.subarray(at + 1)),
      () => new Uint8Array(),
      () => current.subarray(to),
      () => Uint8Array.of(...current.subarray(at, to), ...current.subarray(at)),
      () => Uint8Array.of(...newerField(random), ...current.subarray(at)),
      () =>
        Uint8Array.of(...new Uint8Array(1 + below(random, 10)).fill(0xff), ...current.subarray(at)),
    ])();

    current = Uint8Array.of(...head, ...insert);
  }

  return current;
};

for (const [name, root] of roots) {
  const message = messageOf(schema, name);
  const type = other.lookupType(`sanguine.v1.${name}`);

  const make = (random: Random): Uint8Array =>
    Uint8Array.from(type.encode(makeMessage(schema, message, random).plain).finish());

  test(`${name}: Blood reads and writes what TypeScript does`, SLOW, () => {
    const random = seeded(seed);

    for (let round = 0; round < 1000 * scale; round += 1) {
      const answer = compare(name, make(random));
      assert.equal(answer.kind, "value");
    }
  });

  test(`${name}: Blood keeps what a newer peer added and finds it in the same places`, SLOW, () => {
    const random = seeded(seed + 1);
    const seen = new Map<string, number>();

    for (let round = 0; round < 1000 * scale; round += 1) {
      const { value } = makeMessage(schema, message, random);
      const all = places(schema, message, value);
      const place = all[below(random, all.length)];
      assert.ok(place !== undefined);
      place["unknown"] = newerField(random);
      const newer = root.encode(value);
      assert.ok(newer.ok);
      const answer = compare(name, newer.bytes);
      assert.ok(answer.kind === "value");
      const found = answer.about.slice(0, 2);
      seen.set(found, (seen.get(found) ?? 0) + 1);
    }

    assert.ok(seen.has("u-"), `only ${[...seen.keys()].join(", ")}`);
  });

  test(`${name}: Blood refuses damaged bytes for the same reason at the same place`, SLOW, () => {
    const random = seeded(seed + 2);
    const seen = new Map<string, number>();

    for (let round = 0; round < 4000 * scale; round += 1) {
      const answer = compare(name, damaged(make(random), random));
      const kind = answer.kind === "value" ? "value" : answer.reason;
      seen.set(kind, (seen.get(kind) ?? 0) + 1);
    }

    assert.ok(seen.size >= 6, `only ${[...seen.keys()].join(", ")}`);
  });

  test(`${name}: Blood refuses to write the same values in the same field`, SLOW, () => {
    const random = seeded(seed + 3);
    const seen = new Map<string, number>();

    for (let round = 0; round < 1000 * scale; round += 1) {
      const value = spoiledMessage(schema, message, random);
      const answer = blood.encode(name, packed(schema, message, value));
      same(answer, written(root.encode(value), ""), `${name} in round ${round}`);
      const kind = answer.kind === "value" ? "value" : answer.reason;
      seen.set(kind, (seen.get(kind) ?? 0) + 1);
    }

    assert.ok(seen.size >= 3, `only ${[...seen.keys()].join(", ")}`);
  });
}

for (const [what, entry] of fullEntries) {
  test(`${what} goes through both codecs`, () => {
    const data = encodeEntry(entry);
    assert.ok(data.ok);
    assert.equal(compare("Entry", data.bytes).kind, "value");
    const message = messageOf(schema, "Entry");
    same(blood.encode("Entry", packed(schema, message, plainOf(entry))), written(data, ""), what);
  });
}

test("Blood refuses a length that lies before it allocates", async () => {
  const fresh = await loadBlood(schema);
  fresh.recode("CoreInput", Uint8Array.of(8, 1));
  const before = fresh.memory();

  for (const length of [2 ** 20, 2 ** 28, 2 ** 31, 2 ** 40]) {
    const digits: Array<number> = [];

    for (let rest = length; rest > 0; rest = Math.floor(rest / 128)) {
      digits.push((rest % 128) + (rest >= 128 ? 128 : 0));
    }

    for (const key of [10, 18, 26, 34, 42, 0xfa]) {
      const data = Uint8Array.of(key, ...(key === 0xfa ? [7] : []), ...digits);

      for (const name of roots.keys()) {
        assert.deepEqual(fresh.recode(name, data), expected(name, data));
      }
    }
  }

  assert.equal(fresh.memory(), before);
});

test("every list has the same limit in both codecs", SLOW, () => {
  const lists = listsOf(schema);
  assert.ok(lists.length >= 20, `only ${lists.length} lists`);

  for (const { what, root, max, value, bytes } of lists) {
    const about = messageOf(schema, root);
    const place = `${what} in ${root}`;
    const most = blood.encode(root, packed(schema, about, value(max)));
    same(most, written(rootOf(root).encode(value(max)), ""), place);
    assert.equal(most.kind, "value", place);
    assert.equal(compare(root, bytes(max)).kind, "value", place);

    const over = blood.encode(root, packed(schema, about, value(max + 1)));
    same(over, written(rootOf(root).encode(value(max + 1)), ""), place);
    assert.ok(over.kind === "unwritable" && over.reason === "too_many", place);
    const refused = compare(root, bytes(max + 1));
    assert.ok(refused.kind === "unreadable" && refused.reason === "too_many", place);
  }
});

const remove: Change = { kind: { case: "delete", value: { objectId: "o" } } };
const full = mostItems({ name: "n", value: { kind: { case: "nothing", value: {} } } });

const stored = (changes: ReadonlyArray<Change>): Entry => ({
  ...deletion([]),
  changes: changes.flatMap(({ kind }) =>
    kind.case === "create" ? [{ kind: { case: "created", value: kind.value } }] : [],
  ),
});

const createEmpty: Change = {
  kind: { case: "create", value: { objectId: "o", type: "t", fields: [] } },
};

test("Blood stops reading at the item that is too many", () => {
  const entry = encodeEntry(stored(full.changes));
  assert.ok(entry.ok);
  const edit = encodeEdit(full);
  const content = encodeEditContent({ changes: full.changes });
  assert.ok(edit.ok);
  assert.ok(content.ok);

  const lists: ReadonlyArray<readonly [string, number, Uint8Array]> = [
    ["Edit", 0x22, edit.bytes],
    ["EditContent", 0x0a, content.bytes],
    ["Entry", 0x32, entry.bytes],
    ["EditContent", 0x0a, new Uint8Array(2 * 4060).map((_, at) => (at % 2 === 0 ? 0x0a : 0))],
  ];

  for (const [name, key, most] of lists) {
    assert.equal(compare(name, most).kind, "value");
    assert.deepEqual(compare(name, Uint8Array.of(...most, key, 0)), {
      kind: "unreadable",
      reason: "too_many",
      at: most.length,
    });
  }
});

test("Blood counts all items of an input together", () => {
  const small = encodeEdit(editOf([remove]));
  assert.ok(small.ok);

  const proposal = Buffer.concat([
    wrapped(0x0a, Uint8Array.of(0x0a, 1, 97)),
    Buffer.of(0x10, 1),
    wrapped(0x1a, small.bytes),
  ]);

  const listed = wrapped(0x0a, proposal);
  const body = Buffer.concat(times(maxItems.coreInput / 2, listed));

  assert.equal(compare("CoreInput", wrapped(0x2a, body)).kind, "value");
  const over = wrapped(0x2a, Buffer.concat([body, listed]));
  assert.deepEqual(compare("CoreInput", over), {
    kind: "unreadable",
    reason: "too_many",
    at: over.length - listed.length,
  });
});

const half = maxItems.coreInput / 2;
const oneMore = editOf([...full.changes, remove]);

const groups: ReadonlyArray<
  readonly [string, string, CoreInput | Edit | Entry, string | undefined]
> = [
  ["an entry with the most items", "Entry", stored(full.changes), undefined],
  ["an entry with one more", "Entry", stored([...full.changes, createEmpty]), "Entry"],
  ["an edit with the most items", "Edit", full, undefined],
  ["an edit with one more", "Edit", oneMore, "Edit"],
  ["20 edits with the most items", "CoreInput", groupOf("decide", times(20, full)), undefined],
  [
    "an edit with one more in a group",
    "CoreInput",
    groupOf("decide", [full, oneMore, full]),
    "Edit",
  ],
  [
    "an input with the most items",
    "CoreInput",
    groupOf("preview", times(half, editOf([remove]))),
    undefined,
  ],
  [
    "an input with one more",
    "CoreInput",
    groupOf("preview", [...times(half - 1, editOf([remove])), editOf([remove, remove])]),
    "CoreInput",
  ],
];

for (const [what, root, value, refusedBy] of groups) {
  test(`Blood writes ${what} as TypeScript does`, () => {
    const answer = blood.encode(root, packed(schema, messageOf(schema, root), plainOf(value)));
    same(answer, written(rootOf(root).encode(plainOf(value)), ""), what);

    if (refusedBy === undefined) {
      assert.ok(answer.kind === "value");
      assert.equal(compare(root, answer.bytes).kind, "value");
    } else {
      assert.deepEqual(answer, { kind: "unwritable", reason: "too_many", field: refusedBy });
    }
  });
}

const MOST_TO_WRITE = scale > 1 ? 2 ** 30 : 2 ** 26;

for (const place of limited) {
  const { message, within, root, limit, value, tooLong } = place;

  test(`Blood: ${message} in ${within} may have ${limit} bytes and not one more`, SLOW, () => {
    if (within === "itself") {
      const zeros = blood.read(root, new Uint8Array(limit));
      assert.deepEqual(zeros, { kind: "unreadable", reason: "bad_key", at: 0 });
      const more = blood.read(root, new Uint8Array(limit + 1));
      assert.deepEqual(more, { kind: "unreadable", reason: "message_too_large", at: 0 });
    }

    if (limit > MOST_TO_WRITE) {
      return;
    }

    const about = messageOf(schema, root);
    const full = value(pad(limit - emptySize(message)));
    const wanted = written(rootOf(root).encode(plainOf(full)), "");
    assert.ok(wanted.kind === "value");
    same(blood.encode(root, packed(schema, about, plainOf(full))), wanted, message);
    same(blood.rewrite(root, wanted.bytes), wanted, message);

    const over = value(pad(limit - emptySize(message) + 1));
    same(
      blood.encode(root, packed(schema, about, plainOf(over))),
      { kind: "unwritable", ...tooLong },
      message,
    );
    const refused = blood.read(root, overLimit(place, wanted.bytes));
    assert.ok(refused.kind === "unreadable");
    assert.equal(refused.reason, tooLong.reason);
  });
}

for (const { what, root, limit, value } of largeItems) {
  test(`Blood: ${what} may have ${limit} bytes and not one more`, () => {
    const about = messageOf(schema, root);

    for (const length of [limit, limit + 1]) {
      const item = value(new Uint8Array(length));
      const wanted = written(rootOf(root).encode(plainOf(item)), "");
      same(blood.encode(root, packed(schema, about, plainOf(item))), wanted, what);

      if (wanted.kind === "value") {
        same(blood.rewrite(root, wanted.bytes), wanted, what);
      }
    }
  });
}

const MEBIBYTE = 1_048_576;

const memoryFor = async (root: string, result: Encoded): Promise<number> => {
  assert.ok(result.ok);
  const fresh = await loadBlood(schema);
  assert.equal(fresh.read(root, result.bytes).kind, "value");

  return fresh.memory() / MEBIBYTE;
};

test("reading any message of a client takes less than 8 MiB", SLOW, async () => {
  for (const [what, value] of edits) {
    const message: ClientMessage = { oldestOpenEdit: 1, kind: { case: "edit", value } };
    const taken = await memoryFor("ClientMessage", encodeClientMessage(message));
    assert.ok(taken < 8, `${what} take ${taken} MiB`);
  }
});

const PEAK = 196;

const inputs: ReadonlyArray<readonly [string, CoreInput]> = [
  ["the heaviest group to decide", heaviest("decide")],
  ["the heaviest edits to show", heaviest("preview")],
  ["long texts", inputOf("decide", longTexts)],
  ["texts just past 4 KiB", inputOf("decide", unluckyTexts)],
  [
    "32 MiB of newer fields",
    {
      kind: { case: "read", value: { copy: 1, page: 0 } },
      unknown: new Uint8Array(33_000_000).map((_, at) => (at % 2 === 0 ? 120 : 1)),
    },
  ],
  [
    "10,000 entries",
    {
      kind: {
        case: "load",
        value: { after: 0, entries: times(10_000, new Uint8Array(3300)) },
      },
    },
  ],
];

for (const [what, input] of inputs) {
  test(
    `reading ${what} takes at most three times its bytes and 1 KiB for each item`,
    SLOW,
    async () => {
      const result = encodeCoreInput(input);
      assert.ok(result.ok);
      const taken = await memoryFor("CoreInput", result);
      const most = (3 * result.bytes.length + 1024 * itemsInCoreInput(input)) / MEBIBYTE + 2;
      assert.ok(taken < most, `${taken} MiB, not less than ${most}`);
      assert.ok(taken < PEAK, `${taken} MiB`);
    },
  );
}

test("no input can take more than the peak in the schema", () => {
  const most = (3 * maxBytes.coreInput + 1024 * maxItems.coreInput) / MEBIBYTE + 2;
  assert.ok(most < PEAK, `${most} MiB`);
  assert.ok(source.includes(`takes less than ${PEAK} MiB`));
});
