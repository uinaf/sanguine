import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import { resolve } from "node:path";
import { test } from "node:test";
import { isDeepStrictEqual } from "node:util";
import protobuf from "protobufjs";
import * as v1 from "../../../proto/gen/v1.ts";
import { readSchema } from "../src/model.ts";
import { type Answer, loadBlood, nameFields, packed } from "./blood.ts";
import { fullEntries } from "./entries.ts";
import { emptySize, largeItems, limited, overLimit, pad } from "./limited.ts";
import { below, pick, type Random, seeded } from "./random.ts";
import { rootOf, roots } from "./roots.ts";
import { edits } from "./shapes.ts";
import { spoiledMessage } from "./spoil.ts";
import { makeMessage, messageOf, places } from "./values.ts";

const source = readFileSync(
  resolve(import.meta.dirname, "../../../proto/v1/sanguine.proto"),
  "utf8",
);
const schema = readSchema(source);
const other = protobuf.parse(source, new protobuf.Root()).root;
const blood = await loadBlood(schema);
const scale = Number(process.env["SCHEMA_FUZZ_SCALE"] ?? 1);
const seed = Number(process.env["SCHEMA_FUZZ_SEED"] ?? 23);

const short = (answer: Answer): string =>
  answer.kind === "value"
    ? `${Buffer.from(answer.bytes).toString("hex").slice(0, 200)} ${answer.about.slice(0, 200)}`
    : JSON.stringify(answer);

/** The message stays short, because a full comparison of two large values takes all memory. */
const same = (blood: Answer, typescript: Answer, what: string): void => {
  if (isDeepStrictEqual(blood, typescript)) return;
  assert.fail(`${what}\n  Blood:      ${short(blood)}\n  TypeScript: ${short(typescript)}`);
};

const written = (result: v1.Encoded, about: string): Answer =>
  result.ok
    ? { kind: "value", bytes: result.bytes, about }
    : { kind: "unwritable", ...result.refusal };

const expected = (name: string, data: Uint8Array): Answer => {
  const result = rootOf(name).recode(data);

  if (!result.ok) return { kind: "unreadable", ...result.refusal };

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

  test(`${name}: Blood reads and writes what TypeScript does`, () => {
    const random = seeded(seed);

    for (let round = 0; round < 1_000 * scale; round += 1) {
      const answer = compare(name, make(random));
      assert.equal(answer.kind, "value");
    }
  });

  test(`${name}: Blood keeps what a newer peer added and finds it in the same places`, (context) => {
    const random = seeded(seed + 1);
    const seen = new Map<string, number>();

    for (let round = 0; round < 1_000 * scale; round += 1) {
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

    context.diagnostic(`${name} unknown ${JSON.stringify(Object.fromEntries(seen))}`);
  });

  test(`${name}: Blood refuses damaged bytes for the same reason at the same place`, (context) => {
    const random = seeded(seed + 2);
    const seen = new Map<string, number>();

    for (let round = 0; round < 4_000 * scale; round += 1) {
      const answer = compare(name, damaged(make(random), random));
      const kind = answer.kind === "value" ? "value" : answer.reason;
      seen.set(kind, (seen.get(kind) ?? 0) + 1);
    }

    context.diagnostic(`${name} read ${JSON.stringify(Object.fromEntries(seen))}`);
    assert.ok(seen.size >= 6, `only ${[...seen.keys()].join(", ")}`);
  });

  test(`${name}: Blood refuses to write the same values in the same field`, (context) => {
    const random = seeded(seed + 3);
    const seen = new Map<string, number>();

    for (let round = 0; round < 1_000 * scale; round += 1) {
      const value = spoiledMessage(schema, message, random);
      const answer = blood.encode(name, packed(schema, message, value));
      same(answer, written(root.encode(value), ""), `${name} in round ${round}`);
      const kind = answer.kind === "value" ? "value" : answer.reason;
      seen.set(kind, (seen.get(kind) ?? 0) + 1);
    }

    context.diagnostic(`${name} write ${JSON.stringify(Object.fromEntries(seen))}`);
    assert.ok(seen.size >= 3, `only ${[...seen.keys()].join(", ")}`);
  });
}

for (const [what, entry] of fullEntries) {
  test(`${what} goes through both codecs`, () => {
    const data = v1.encodeEntry(entry);
    assert.ok(data.ok);
    assert.equal(compare("Entry", data.bytes).kind, "value");
    const message = messageOf(schema, "Entry");
    same(blood.encode("Entry", packed(schema, message, entry)), written(data, ""), what);
  });
}

test("Blood refuses a length that lies before it allocates", async () => {
  const fresh = await loadBlood(schema);
  fresh.recode("CoreInput", Uint8Array.of(8, 1));
  const before = fresh.memory();

  for (const length of [2 ** 20, 2 ** 28, 2 ** 31, 2 ** 40]) {
    const digits: number[] = [];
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

test("Blood refuses one item too many", () => {
  const change = v1.encodeEditContent({
    changes: [{ kind: { case: "delete", value: { objectId: "o" } } }],
  });
  assert.ok(change.ok);
  const many = (count: number): Uint8Array =>
    Uint8Array.from(Buffer.concat(Array.from({ length: count }, () => change.bytes)));

  assert.equal(compare("EditContent", many(10_000)).kind, "value");
  assert.deepEqual(compare("EditContent", many(10_001)), {
    kind: "unreadable",
    reason: "too_many",
    at: 10_000 * change.bytes.length,
  });
});

const MOST_TO_WRITE = scale > 1 ? 2 ** 30 : 2 ** 26;

for (const place of limited) {
  const { message, within, root, limit, value, tooLong } = place;

  test(`Blood: ${message} in ${within} may have ${limit} bytes and not one more`, () => {
    if (within === "itself") {
      const zeros = blood.read(root, new Uint8Array(limit));
      assert.deepEqual(zeros, { kind: "unreadable", reason: "bad_key", at: 0 });
      const more = blood.read(root, new Uint8Array(limit + 1));
      assert.deepEqual(more, { kind: "unreadable", reason: "message_too_large", at: 0 });
    }

    // One output of 288 MiB takes more than 1 GiB to write, so only a long run does it.
    if (limit > MOST_TO_WRITE) return;

    const about = messageOf(schema, root);
    const full = value(pad(limit - emptySize(message)));
    const wanted = written(rootOf(root).encode(full), "");
    assert.ok(wanted.kind === "value");
    same(blood.encode(root, packed(schema, about, full)), wanted, message);
    same(blood.rewrite(root, wanted.bytes), wanted, message);

    const over = value(pad(limit - emptySize(message) + 1));
    same(
      blood.encode(root, packed(schema, about, over)),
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
      const wanted = written(rootOf(root).encode(item), "");
      same(blood.encode(root, packed(schema, about, item)), wanted, what);
      if (wanted.kind === "value") same(blood.rewrite(root, wanted.bytes), wanted, what);
    }
  });
}

test("reading one edit of the largest size takes less than 20 MiB", async (context) => {
  for (const [what, edit] of edits) {
    const data = v1.encodeEdit(edit);
    assert.ok(data.ok);
    const fresh = await loadBlood(schema);
    assert.equal(fresh.read("Edit", data.bytes).kind, "value");
    context.diagnostic(`${what}: ${data.bytes.length} bytes take ${fresh.memory()}`);
    assert.ok(fresh.memory() < 20 * 1_048_576, `${what} take ${fresh.memory()} bytes`);
  }
});
