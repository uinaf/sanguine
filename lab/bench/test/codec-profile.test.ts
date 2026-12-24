import type { Profiler } from "node:inspector";

import { expect, test } from "vite-plus/test";

import { isCodec, messageTypes, shareOfCodec } from "../time/codec-profile.ts";
import { requireNames } from "../time/codec-names.ts";
import { codeOf, namesOf } from "../time/wasm-code.ts";

type Call = { name: string; samples?: number; calls?: ReadonlyArray<Call>; isScript?: boolean };

const hash = "$0123456789abcdef0123456789abcdef";
const messages = messageTypes("pub struct Edit {\npub struct Value {", "struct Value {");

function profileOf(root: Call): Profiler.Profile {
  const nodes: Array<Profiler.ProfileNode> = [];
  const samples: Array<number> = [];

  const add = ({ name, samples: own = 0, calls = [], isScript = false }: Call): number => {
    const id = nodes.length + 1;
    const url = isScript ? "file:///round.ts" : "wasm://wasm/1";
    const callFrame = { functionName: name, scriptId: "1", url, lineNumber: 0, columnNumber: 0 };
    const node: Profiler.ProfileNode = { id, callFrame, children: [] };

    nodes.push(node);
    samples.push(...Array<number>(own).fill(id));
    node.children = calls.map(add);

    return id;
  };

  add(root);

  return { nodes, samples, timeDeltas: samples.map(() => 50), startTime: 0, endTime: 0 };
}

const reading: Call = { name: `blood$schema_schema.v1.read_edit${hash}`, samples: 300 };
const writing: Call = { name: `blood$schema_schema.v1.write_edit${hash}`, samples: 200 };
const deciding = (...calls: ReadonlyArray<Call>): Call => ({ name: "decide", samples: 900, calls });

const edits = (...calls: ReadonlyArray<Call>): Call => ({
  ...{ name: "(root)", isScript: true },
  calls: [
    { name: "timedEdits", isScript: true, samples: 70, calls: [{ name: "sanguine_step", calls }] },
    { name: "undo", isScript: true, calls: [{ name: "sanguine_step", calls: [reading] }] },
  ],
});

const shareOf = (...calls: ReadonlyArray<Call>): number =>
  shareOfCodec(profileOf(edits(...calls)), { timed: "timedEdits", messages }).share;

test("all functions of the schema count, wherever the core calls them", () => {
  expect(shareOf(deciding(reading, writing))).toBeCloseTo(500 / 1400);
  expect(shareOf(reading, deciding(), { name: "encoded", calls: [writing] })).toBeCloseTo(
    500 / 1400,
  );
});

test("what the codec calls counts, and what frees a message", () => {
  const allocating: Call = { name: "__blood_wasm_alloc", samples: 100 };

  expect(shareOf(deciding({ ...reading, calls: [allocating] }, writing))).toBeCloseTo(600 / 1500);
  expect(shareOf(deciding(reading, writing, allocating))).toBeCloseTo(500 / 1500);

  for (const [name, isMessage] of [
    ["__blood_drop_t_Edit", true],
    ["__blood_drop_t_Buf_Edit", true],
    ["__blood_drop_t_Value", false],
    ["__blood_drop_t_BTreeMap_Str_Client", false],
  ] as const) {
    expect(shareOf(deciding(reading, writing, { name, samples: 100 }))).toBeCloseTo(
      (isMessage ? 600 : 500) / 1500,
    );
  }
});

test("a profile without the codec, or with few samples, gives no share", () => {
  expect(() => shareOf(deciding(reading))).toThrow("does not show the functions");
  expect(() => shareOf(deciding(), deciding())).toThrow("does not show the functions");
  expect(() => shareOf(reading, writing)).toThrow("500 samples");
});

const required = [
  ...["read_core_input", "read_decide", "read_proposal", "read_author", "Edit.has_unknown"],
  ...["Entry.encode", "CoreOutput.encode", "write_entry", "write_core_output", "write_value"],
  ...["read_create", "read_field", "read_value", "write_create", "write_field", "write_field_set"],
  ...["read_delete", "write_deleted", "write_canvas_object", "write_stored_field"],
].map((name) => `blood$schema_schema.v1.${name}`);

const helpers = [
  ...["Reader.text", "Reader.bytes", "Reader.length", "copied"],
  ...["Writer.text", "Writer.bytes", "Writer.pair", "Writer.grow"],
].map((name) => `blood$schema_schema.wire.${name}`);

const freed = ["Edit", "Entry", "Field", "Create", "CanvasObject", "StoredField"];
const drops = [...freed, "Buf_Vec_u8"].map((type) => `__blood_drop_t_${type}`);
const build = [...required, ...helpers].map((name) => `${name}${hash}`).concat(drops);
const freedTypes = messageTypes(freed.map((type) => `struct ${type} {`).join("\n"), "");

const check = (names: ReadonlyArray<string>) =>
  requireNames(names, ["create", "move", "set", "text", "delete"], (name) =>
    isCodec(name, freedTypes),
  );

test("a build that lost some of its names gives no answer, and says which", () => {
  const renamed = build.map((name) =>
    name.replace(/^b(?=lood\$schema_schema\.(?:v1\.|wire\.Reader\.text))/u, "x"),
  );

  expect(() => check(build)).not.toThrow();
  expect(() => check(renamed)).toThrow(
    /messages of a create: .*v1\.read_proposal.*wire\.Reader\.text/u,
  );

  for (const lost of build) {
    expect(() => check(build.filter((name) => name !== lost))).toThrow(lost.replace(hash, ""));
  }
});

test("a function that frees a type of the core too does not count as found", () => {
  expect(() =>
    requireNames(build, ["create"], (name) => isCodec(name, new Set(["Edit", "Entry"]))),
  ).toThrow("__blood_drop_t_Create, __blood_drop_t_Field");
});

test("the names of a build come from its section for names", async () => {
  const name = [...Buffer.from("name")];
  const list = [2, 0, 1, 97, 1, 2, 98, 99];

  const module = await WebAssembly.compile(
    Uint8Array.from([
      ...[0, 97, 115, 109, 1, 0, 0, 0],
      ...[0, name.length + 1 + 3 + 2 + list.length, name.length, ...name],
      ...[0, 1, 0, 1, list.length, ...list],
    ]),
  );

  expect(namesOf(module)).toEqual(["a", "bc"]);
});

test("names do not count as code, and everything else does", () => {
  const header = [0, 97, 115, 109, 1, 0, 0, 0];
  const names = [0, 5, 4, 110, 97, 109, 101];
  const code = [10, 2, 1, 7];

  expect(codeOf(Uint8Array.from([...header, ...code, ...names]))).toEqual(
    Buffer.from([...header, ...code]),
  );
  expect(codeOf(Uint8Array.from([...header, ...code]))).not.toEqual(
    codeOf(Uint8Array.from([...header, 10, 2, 1, 8])),
  );
  expect(() => codeOf(Uint8Array.from([...header, 10, 9, 1]))).toThrow("cut short");
});
