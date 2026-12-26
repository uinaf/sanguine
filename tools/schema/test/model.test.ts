import assert from "node:assert/strict";
import { test } from "vite-plus/test";
import { blood } from "../src/blood.ts";
import { readSchema } from "../src/model.ts";
import { typescript } from "../src/typescript.ts";

const file = (body: string): string => `syntax = "proto3";\npackage sanguine.v9;\n${body}`;
const root = "option (sanguine.limits.message) = {root: true, max_bytes: 10, max_depth: 1};";
const limit = (text: string): string => `[(sanguine.limits.field) = {${text}}]`;

const refused: ReadonlyArray<readonly [string, string, RegExp]> = [
  ["text without a limit", `message A { ${root} string a = 1; }`, /A\.a: needs max_bytes/u],
  [
    "a list without a limit",
    `message A { ${root} repeated B b = 1; } message B {}`,
    /A\.b: needs max_count/u,
  ],
  [
    "a root without a size",
    "message A { option (sanguine.limits.message) = {root: true}; }",
    /A: a root needs/u,
  ],
  [
    "a limit that does not exist",
    `message A { ${root} string a = 1 ${limit("max_byte: 1")}; }`,
    /max_byte does not fit/u,
  ],
  [
    "a limit on the wrong type",
    `message A { ${root} bool a = 1 ${limit("max: 1")}; }`,
    /max does not fit/u,
  ],
  [
    "a limit past 2^53 - 1",
    `message A { ${root} uint64 a = 1 ${limit("max: 9007199254740993")}; }`,
    /A\.a/u,
  ],
  [
    "a message in itself",
    `message A { ${root} B b = 1; } message B { B b = 1; }`,
    /B: contains itself/u,
  ],
  [
    "nesting past max_depth",
    `message A { ${root} B b = 1; } message B { C c = 1; } message C {}`,
    /A: nests 2 deep/u,
  ],
  ["a message that no root uses", `message A { ${root} } message B {}`, /B: is not reachable/u],
  ["a float", `message A { ${root} double a = 1; }`, /double is not supported/u],
  ["a plain int64", `message A { ${root} int64 a = 1; }`, /int64 is not supported/u],
  ["a map", `message A { ${root} map<string, string> a = 1; }`, /maps are not supported/u],
  ["a high field number", `message A { ${root} bool a = 31; }`, /end at 30/u],
  [
    "bytes that hold a message without a name",
    `message A { ${root} bytes a = 1 ${limit('max_bytes: 1, encodes: "B"')}; }`,
    /A\.a: encodes must be the name of a message/u,
  ],
  [
    "bytes that hold a message that is not a root",
    `message A { ${root} bytes a = 1 ${limit('max_bytes: 1, encodes: "B"')}; B b = 2; } message B {}`,
    /A\.a: encodes B, which is not a root/u,
  ],
  [
    "packed bytes that hold no message",
    `message A { ${root} bytes a = 1 ${limit("max_bytes: 1, deflated: true")}; }`,
    /A\.a: deflated needs encodes/u,
  ],
  [
    "a text that holds a message",
    `message A { ${root} string a = 1 ${limit('max_bytes: 1, encodes: "A"')}; }`,
    /encodes does not fit/u,
  ],
  [
    "a smallest signed number",
    `message A { ${root} sint64 a = 1 ${limit("min: 1")}; }`,
    /min does not fit/u,
  ],
  [
    "a signed number that is always 0",
    `message A { ${root} sint64 a = 1 ${limit("max: 0")}; }`,
    /A\.a: max of a signed number is 0/u,
  ],
  ["an enum without zero", `message A { ${root} } enum E { E_ONE = 1; }`, /E/u],
];

for (const [what, body, why] of refused) {
  test(`the generator refuses ${what}`, () => {
    assert.throws(() => readSchema(file(body)), why);
  });
}

const list = (name: string, number: number, more: string): string =>
  `repeated string ${name} = ${number} ${limit(`max_bytes: 1, max_count: 7${more}`)};`;

test("Blood gets the limit of a list as a constant only where the core counts", () => {
  const lists = `${list("old_ids", 1, ", core_counts: true")} ${list("ids", 2, "")}`;
  const constants = blood(readSchema(file(`message A { ${root} ${lists} }`)), "a.proto", "v9");

  assert.deepEqual(constants.match(/^pub const .*$/gmu), ["pub const MAX_A_OLD_IDS: u64 = 7"]);
});

test("the limit on levels is a constant for the core and for others", () => {
  const levels = root.replace("max_depth: 1", "max_depth: 1, max_levels: 9");
  const schema = readSchema(file(`message A { ${levels} }`));

  assert.match(blood(schema, "a.proto", "v9"), /^pub const MAX_A_LEVELS: u64 = 9$/mu);
  assert.match(typescript(schema, "a.proto", "v9").open, /^ {2}maxLevels,$/mu);
});
