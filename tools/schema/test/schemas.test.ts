import assert from "node:assert/strict";
import { inspect, isDeepStrictEqual } from "node:util";
import { is, number, string } from "valibot";
import { test } from "vite-plus/test";
import type { Encoded, WriteRefusal } from "../../../proto/gen/v1.ts";
import type { Field, Message } from "../src/model.ts";
import { camel } from "../src/names.ts";
import {
  effectOf,
  effects,
  type Fault,
  fieldAt,
  isList,
  isObject,
  inJsonOf,
  type Json,
  jsonOf,
  jsonSchemaTakes,
  type Path,
  pathsInJsonSchema,
  plainOfJson,
  readJson,
  sent,
} from "./json.ts";
import { largeItems, limited, pad, emptySize } from "./limited.ts";
import { listsOf, waysTo } from "./lists.ts";
import { below, pick, type Random, seeded } from "./random.ts";
import { rootOf } from "./roots.ts";
import { mostItems } from "./shapes.ts";
import { smallest, spoiledMessage } from "./spoil.ts";
import {
  asPlain,
  makeMessage,
  messageOf,
  places,
  type Plain,
  plainOf,
  type PlainValue,
} from "./values.ts";
import { protocol as schema } from "./schema.ts";

const scale = Number(process.env["SCHEMA_FUZZ_SCALE"] ?? 1);
const seed = Number(process.env["SCHEMA_FUZZ_SEED"] ?? 23);
const SLOW = { timeout: 60_000 * scale };

const named = (refused: string) => {
  const [holder = "", name = ""] = refused.split(".");
  const message = schema.messages.find((found) => found.name === holder);

  return { message, field: message?.fields.find((item) => camel(item.name) === name) };
};

const isForCodec = ({ reason, field: refused }: WriteRefusal): boolean => {
  const { message, field } = named(refused);

  switch (reason) {
    case "message_too_large":
    case "bad_unknown":
      return true;
    case "too_long":
      return field?.type.kind === "message";
    case "too_many":
      return field === undefined && message?.maxItems !== undefined;
    case "out_of_range":
      return field?.countsFrom !== undefined;
    default:
      return false;
  }
};

const isGap = (refusal: WriteRefusal, json: Json): boolean =>
  isForCodec(refusal) ||
  refusal.reason === "bad_text" ||
  (refusal.reason === "too_long" &&
    named(refusal.field).field?.type.kind === "text" &&
    /\P{ASCII}/u.test(JSON.stringify(json)));

const compare = (name: string, value: Plain, what: string): Encoded => {
  const written = rootOf(name).encode(value);
  const effect = effectOf(name);
  const json = jsonOf(schema, messageOf(schema, name), value);
  assert.equal(effect.is(value), written.ok, `${what}: Effect and the codec, on the value`);

  const text = sent(json);
  const read = effect.fromJson(text);
  assert.equal(read.ok, written.ok, `${what}: Effect and the codec, on the JSON`);
  const taken = jsonSchemaTakes(name, text);
  const mine = inJsonOf(name).read(text);
  const out = inJsonOf(name).write(value);
  assert.equal(mine.ok, written.ok, `${what}: the reader without Effect`);
  assert.equal(out.ok, written.ok, `${what}: the writer without Effect`);

  if (!written.ok) {
    assert.deepEqual(out.ok || out.refusal, written.refusal, what);
    assert.ok(
      !taken || isGap(written.refusal, json),
      `${what}: ${JSON.stringify(written.refusal)}`,
    );

    return written;
  }

  assert.ok(taken, `${what}: JSON Schema refuses what the codec takes`);
  assert.ok(read.ok && mine.ok && out.ok);
  assert.deepEqual(rootOf(name).encode(read.value), written, what);
  assert.deepEqual(rootOf(name).encode(plainOf(mine.value)), written, what);
  assert.deepEqual(sent(out.json), effect.toJson(value), what);
  assert.deepEqual(sent(json), effect.toJson(value), what);

  return written;
};

test("every root that peers send or store has an Effect Schema in these tests", () => {
  const names = schema.messages.filter(({ root }) => root !== undefined).map(({ name }) => name);
  assert.deepEqual([...effects.keys()], names);
});

for (const name of effects.keys()) {
  const message = messageOf(schema, name);

  test(`${name}: the codec and both schemas take the same messages`, SLOW, () => {
    const random = seeded(seed);

    for (let round = 0; round < 600 * scale; round += 1) {
      const { value } = makeMessage(schema, message, random);

      if (random() < 0.4) {
        pick(random, [value, ...places(schema, message, value)])["unknown"] = pad(
          7 + below(random, 9),
        );
      }

      assert.ok(compare(name, value, `round ${round}`).ok);
    }
  });

  test(`${name}: the codec and both schemas refuse the same broken messages`, SLOW, () => {
    const random = seeded(seed + 1);
    const seen = new Map<string, number>();

    for (let round = 0; round < 1500 * scale; round += 1) {
      const value = spoiledMessage(schema, message, random);
      const written = compare(name, value, `round ${round}`);
      const reason = written.ok ? "taken" : written.refusal.reason;
      seen.set(reason, (seen.get(reason) ?? 0) + 1);
    }

    assert.ok((seen.get("taken") ?? 0) > 20 && seen.size >= 4, JSON.stringify([...seen]));
  });
}

const saidByCodec = /^the codec refuses it: (?<reason>\w+) in (?<field>[\w.]+)$/u;

const placesOf = (name: string, json: Json, faults: ReadonlyArray<Fault>): ReadonlyArray<string> =>
  faults.map(
    ({ message, path }) =>
      saidByCodec.exec(message)?.groups?.["field"] ?? fieldAt(schema, name, json, path),
  );

const isWithin = (path: Path, outer: Path): boolean => outer.every((key, at) => key === path[at]);

const isFromOtherOption = (path: Path, place: Path, paths: ReadonlyArray<Path>): boolean =>
  paths.some((other) => {
    const union = other.slice(0, -1);

    return other.at(-1) === "case" && isWithin(place, union) && isWithin(path, union);
  });

for (const name of effects.keys()) {
  test(`${name}: both schemas refuse one fault where the codec does`, SLOW, () => {
    const random = seeded(seed + 3);
    const seen = new Map<string, number>();
    const message = messageOf(schema, name);

    for (let round = 0; round < 1500 * scale; round += 1) {
      const value = spoiledMessage(schema, message, random, 1);
      const written = rootOf(name).encode(value);

      if (written.ok) {
        continue;
      }

      const { reason, field } = written.refusal;
      const json = sent(jsonOf(schema, message, value));
      const what = `round ${round}: ${reason} in ${field}`;
      const { faultsInJson, faultsInValue } = effectOf(name);
      const faults = faultsInJson(json);
      assert.deepEqual(placesOf(name, json, faults), [field], `${what}: Effect, on the JSON`);
      const byCodec = faults.some(({ message: said }) => saidByCodec.test(said));
      assert.ok(!byCodec || isForCodec(written.refusal), `${what}: only the codec saw it`);
      const inValue = placesOf(name, json, faultsInValue(value));
      assert.deepEqual(inValue, [field], `${what}: Effect, on the value`);
      const mine = inJsonOf(name).read(json);
      assert.ok(!mine.ok);
      const isTooLongToo = reason === "out_of_range" && isForCodec(written.refusal);
      const reasons = isTooLongToo ? [reason, "too_many"] : [reason];
      assert.ok(reasons.includes(mine.refusal.reason), `${what}, not ${mine.refusal.reason}`);
      assert.deepEqual(mine.refusal.path, faults[0]?.path, `${what}: the reader without Effect`);
      assert.equal(mine.refusal.field, byCodec ? field : undefined, what);
      const paths = pathsInJsonSchema(name, json);

      if (paths.length === 0) {
        assert.ok(isGap(written.refusal, json), `${what}: JSON Schema`);
      } else {
        const place = faults[0]?.path ?? [];
        const listed = paths.map((path) => path.join("/"));
        assert.ok(listed.includes(place.join("/")), `${what}: JSON Schema`);

        const elsewhere = paths.filter(
          (path) => !isWithin(place, path) && !isFromOtherOption(path, place, paths),
        );

        assert.deepEqual(elsewhere, [], `${what}: JSON Schema`);
      }

      seen.set(field, (seen.get(field) ?? 0) + 1);
    }

    assert.ok(seen.size >= 4, JSON.stringify([...seen]));
  });
}

const STRANGE_TEXTS = [
  "",
  "x",
  "AAAA",
  "AB==",
  "AA",
  "A===",
  "AA==",
  "AA==\n",
  "_-==",
  "1",
  "\ud800",
  "é".repeat(40),
  "x".repeat(65),
  "unknown",
] as const;

const STRANGE_NUMBERS = [0, 1, 2, 9, -1, -0, 1.5, 2 ** 31, 2 ** 53 - 1, 2 ** 53] as const;

const strange = (random: Random, json: Json): Json => {
  if (random() < 0.85) {
    if (is(string(), json)) {
      return pick(random, STRANGE_TEXTS);
    }

    if (is(number(), json)) {
      return pick(random, STRANGE_NUMBERS);
    }
  }

  return pick<Json>(random, [null, true, "x", 1, {}, [], [1], { case: "unknown" }]);
};

const broken = (json: Json, random: Random): Json => {
  const choice = random();

  if (isList(json)) {
    const at = below(random, json.length + 1);

    return choice < 0.1 || at === json.length
      ? [...json, ...(choice < 0.6 ? json.slice(0, 1) : [strange(random, json)])]
      : json.map((item, index) => (index === at ? broken(item, random) : item));
  }

  if (!isObject(json)) {
    return strange(random, json);
  }

  const entries = Object.entries(json);
  const chosen = entries[below(random, entries.length)];

  if (chosen === undefined || choice < 0.05) {
    const extra = pick(random, ["extra", "unknown", "value", "constructor", "Case"]);

    return { ...json, [extra]: pick(random, STRANGE_TEXTS) };
  }

  const [key, inner] = chosen;

  if (choice < 0.1) {
    return Object.fromEntries(entries.filter(([name]) => name !== key));
  }

  return choice < 0.12 ? strange(random, json) : { ...json, [key]: broken(inner, random) };
};

for (const name of effects.keys()) {
  test(`${name}: both schemas and the codec agree about strange JSON`, SLOW, () => {
    const random = seeded(seed + 2);
    const message = messageOf(schema, name);
    const seen = { taken: 0, refused: 0 };

    for (let round = 0; round < 1500 * scale; round += 1) {
      const { value } = makeMessage(schema, message, random);
      const json = sent(broken(jsonOf(schema, message, value), random));
      const what = `round ${round}: ${JSON.stringify(json)}`;
      const read = effectOf(name).fromJson(json);
      const mine = inJsonOf(name).read(json);
      assert.equal(mine.ok, read.ok, what);

      if (!mine.ok && mine.refusal.field === undefined) {
        const places = effectOf(name).faultsInJson(json);
        const { path: place } = mine.refusal;
        const aroundCase = place.at(-1) === "case" ? place.slice(0, -1) : place;

        const isThere = places.some(
          ({ path }) => isDeepStrictEqual(path, place) || isDeepStrictEqual(path, aroundCase),
        );

        assert.ok(isThere, `${what}: ${JSON.stringify(mine.refusal)}`);
      }

      if (!jsonSchemaTakes(name, json)) {
        assert.equal(read.ok, false, what);
        seen.refused += 1;
        continue;
      }

      const plain = plainOfJson(schema, message, json);
      const written = rootOf(name).encode(plain);
      assert.equal(read.ok, written.ok, what);
      assert.ok(written.ok || isGap(written.refusal, json), what);
      seen.taken += 1;
    }

    assert.ok(seen.taken > 100 && seen.refused > 300, JSON.stringify(seen));
  });
}

interface Edge {
  readonly value: PlainValue;
  readonly fits: boolean;
  readonly inJsonSchema?: boolean;
}

const textEdges = (min: number, max: number): ReadonlyArray<Edge> => [
  ...(min > 0 ? [{ value: "x".repeat(min - 1), fits: false }] : [{ value: "", fits: true }]),
  { value: "x".repeat(Math.max(min, 1)), fits: true },
  { value: "x".repeat(max), fits: true },
  { value: "x".repeat(max + 1), fits: false },
  ...["é", "漢", "🩸"].flatMap((letter) => {
    const size = Buffer.byteLength(letter);
    const most = letter.repeat(Math.floor(max / size)) + "x".repeat(max % size);

    return [
      { value: letter, fits: true },
      { value: most, fits: true },
      { value: `${most}x`, fits: false, inJsonSchema: true },
      { value: letter.repeat(max + 1), fits: false },
    ];
  }),
  { value: "\ud83e", fits: false, inJsonSchema: true },
  { value: "\u0000", fits: true },
];

const wholeEdges = (min: number, max: number): ReadonlyArray<Edge> => [
  { value: min, fits: true },
  { value: max, fits: true },
  { value: min - 1, fits: false },
  { value: max + 1, fits: false },
  { value: 1.5, fits: false },
  { value: 1e300, fits: false },
  { value: Number.NaN, fits: false },
  { value: Number.POSITIVE_INFINITY, fits: false },
  { value: -0, fits: min <= 0 },
];

const byteEdges = (min: number, max: number): ReadonlyArray<Edge> =>
  [min - 1, min, min + 1, min + 2, max - 2, max - 1, max, max + 1, max + 2, max + 3].flatMap(
    (length) =>
      length < 0 ? [] : [{ value: new Uint8Array(length), fits: length >= min && length <= max }],
  );

const edgesOf = ({ type }: Field): ReadonlyArray<Edge> => {
  switch (type.kind) {
    case "text":
      return textEdges(type.minBytes, type.maxBytes);
    case "bytes":
      return byteEdges(type.minBytes, type.maxBytes);
    case "unsigned":
      return wholeEdges(type.min, type.max);
    case "signed":
      return wholeEdges(-type.max, type.max);
    case "enum":
      return wholeEdges(type.min, 2 ** 31 - 1);
    case "flag":
      return [true, false].map((value) => ({ value, fits: true }));
    case "message":
      return [];
  }
};

const holding = (message: Message, field: Field, value: PlainValue): Plain => {
  const whole = asPlain(smallest(schema, { kind: "message", name: message.name, required: true }));

  return field.oneof === undefined
    ? { ...whole, [camel(field.name)]: field.maxCount === undefined ? value : [value] }
    : { ...whole, [camel(field.oneof)]: { case: camel(field.name), value } };
};

const scalars = schema.messages.flatMap((message) =>
  message.fields.flatMap((field) => (field.type.kind === "message" ? [] : [{ message, field }])),
);

for (const { message, field } of scalars) {
  const where = `${message.name}.${field.name}`;

  test(`${where}: both schemas keep the exact limits of the file`, SLOW, () => {
    for (const { value, fits, inJsonSchema = fits } of edgesOf(field)) {
      for (const { root, build } of waysTo(schema, message.name).slice(0, 3)) {
        const whole = build(holding(message, field, value));
        const json = sent(jsonOf(schema, messageOf(schema, root), whole));
        const what = `${where} with ${inspect(value, { maxStringLength: 20 })} in ${root}`;
        const isWhole = where === "Compressed.deflate" && JSON.stringify(json).length > 22_369_000;
        assert.equal(jsonSchemaTakes(root, json), inJsonSchema, `${what}: JSON Schema`);
        assert.equal(compare(root, whole, what).ok, fits && !isWhole, what);
      }
    }
  });
}

test("both schemas keep the limit of every list", SLOW, () => {
  for (const { what, root, max, value } of listsOf(schema)) {
    const about = messageOf(schema, root);
    compare(root, value(max), what);
    assert.equal(jsonSchemaTakes(root, jsonOf(schema, about, value(max))), true, what);
    assert.equal(jsonSchemaTakes(root, jsonOf(schema, about, value(max + 1))), false, what);
    assert.equal(effectOf(root).is(value(max + 1)), false, what);
  }
});

test("Effect counts all items and all bytes, which JSON Schema cannot", SLOW, () => {
  const full = mostItems({ name: "n", value: { kind: { case: "unknown" } } });
  assert.ok(compare("Edit", plainOf(full), "the most items").ok);
  const [first] = full.changes;
  assert.ok(first !== undefined);
  const more = { ...full, changes: [...full.changes, first] };
  assert.deepEqual(compare("Edit", plainOf(more), "one more item"), {
    ok: false,
    refusal: { reason: "too_many", field: "Edit" },
  });

  for (const { message, within, root, limit, value } of limited) {
    if (!effects.has(root)) {
      continue;
    }

    const room = limit - emptySize(message);
    const what = `${message} in ${within}`;
    assert.ok(compare(root, plainOf(value(pad(room))), what).ok, what);
    assert.ok(!compare(root, plainOf(value(pad(room + 1))), what).ok, what);
  }

  for (const { what, root, limit, value } of largeItems) {
    if (!effects.has(root)) {
      continue;
    }

    assert.ok(compare(root, plainOf(value(new Uint8Array(limit))), what).ok, what);
    assert.ok(!compare(root, plainOf(value(new Uint8Array(limit + 1))), what).ok, what);
  }
});

const wholeIn = (digits: string): string =>
  `{"changes":[{"kind":{"case":"setField","value":{"objectId":"o","field":{"name":"n","value":{"kind":{"case":"whole","value":${digits}}}},"type":"t"}},"seenUpTo":0}],"madeIn":"history","madeAt":0,"random":"AAAAAAAAAAAAAAAAAAAAAA==","run":0,"countsIn":""}`;

const numbers: ReadonlyArray<readonly [digits: string, becomes: number | undefined]> = [
  ["9007199254740991", 9_007_199_254_740_991],
  ["-9007199254740991", -9_007_199_254_740_991],
  ["9007199254740992", undefined],
  ["9007199254740993", undefined],
  ["-9007199254740992", undefined],
  ["9007199254740991.4", 9_007_199_254_740_991],
  ["9007199254740991.5", undefined],
  ["1e400", undefined],
  ["1.0", 1],
  ["1e3", 1000],
  ["0.1", undefined],
  ["-0", 0],
  ['"1"', undefined],
  ["null", undefined],
];

for (const [digits, becomes] of numbers) {
  test(`the number ${digits} in JSON ${becomes === undefined ? "is refused" : `is ${becomes}`}`, () => {
    const json = readJson(wholeIn(digits));
    assert.equal(jsonSchemaTakes("EditContent", json), becomes !== undefined);
    const read = effectOf("EditContent").fromJson(json);
    assert.equal(read.ok, becomes !== undefined);
    assert.equal(inJsonOf("EditContent").read(json).ok, becomes !== undefined);

    if (read.ok && becomes !== undefined) {
      const wanted = effectOf("EditContent").fromJson(readJson(wholeIn(String(becomes))));
      assert.ok(wanted.ok);
      const { encode, recode } = rootOf("EditContent");
      assert.deepEqual(encode(read.value), encode(wanted.value));
      const written = encode(read.value);
      assert.ok(written.ok);
      const back = recode(written.bytes);
      assert.ok(back.ok);
      const again = JSON.stringify(effectOf("EditContent").toJson(back.value));
      assert.equal(again, wholeIn(String(becomes)));
    }
  });
}
