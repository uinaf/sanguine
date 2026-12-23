import assert from "node:assert/strict";
import { execFile } from "node:child_process";
import { cp, mkdtemp, readFile, rm, writeFile } from "node:fs/promises";
import { tmpdir } from "node:os";
import { join, resolve } from "node:path";
import { afterAll, beforeAll, test } from "vite-plus/test";
import { changesSince } from "../src/frozen.ts";
import { readSchema } from "../src/model.ts";

const root = resolve(import.meta.dirname, "../../..");
const v1 = await readFile(join(root, "proto/v1/sanguine.proto"), "utf8");

const example = `syntax = "proto3";
package sanguine.v9;

// The only message that is sent.
message Note {
  option (sanguine.limits.message) = {root: true, max_bytes: 4096, max_depth: 2, max_items: 20};
  string id = 1 [(sanguine.limits.field) = {min_bytes: 1, max_bytes: 64}];
  uint64 number = 2 [(sanguine.limits.field) = {min: 1, max: 1000}];
  repeated Line lines = 3 [(sanguine.limits.field) = {max_count: 10}];
  Color color = 4;
  oneof end {
    bool open = 5;
    Line last = 6;
  }
}

message Line {
  string text = 1 [(sanguine.limits.field) = {max_bytes: 100}];
  Mark mark = 2 [(sanguine.limits.field) = {required: true}];
}

message Mark {}

enum Color {
  COLOR_UNSPECIFIED = 0;
  COLOR_RED = 1;
}
`;

const changed = (from: string, to: string): ReadonlyArray<string> => {
  const source = example.replace(from, () => to);
  assert.notEqual(source, example);

  return changesSince(readSchema(example), readSchema(source));
};

const refused: ReadonlyArray<readonly [string, string, string, ReadonlyArray<string>]> = [
  [
    "a raised limit",
    "max_count: 10}",
    "max_count: 11}",
    ["Note.lines: max_count was 10 and is 11"],
  ],
  ["a lowered limit", "max_count: 10}", "max_count: 9}", ["Note.lines: max_count was 10 and is 9"]],
  [
    "a raised message limit",
    "max_items: 20",
    "max_items: 21",
    ["Note: max_items was 20 and is 21"],
  ],
  [
    "a reader that drops unknown fields",
    "max_items: 20",
    "max_items: 20, drops_unknown: true",
    ["Note: drops_unknown was false and is true"],
  ],
  ["a removed limit", ", max_items: 20", "", ["Note: max_items was 20 and is not set"]],
  [
    "a new limit",
    "message Mark {}",
    "message Mark { option (sanguine.limits.message) = {max_bytes: 9}; }",
    ["Mark: max_bytes was not set and is 9"],
  ],
  ["a new number", "text = 1", "text = 3", ["Line.text: number was 1 and is 3"]],
  ["a new type", "bool open", "sint64 open", ["Note.open: kind was flag and is signed"]],
  ["a new name", "string text", "string words", ["Line.text is gone", "Line.words is new"]],
  ["a field more", "Color color = 4;", "Color color = 4; bool a = 7;", ["Note.a is new"]],
  ["a field less", "  Color color = 4;\n", "", ["Note.color is gone"]],
  [
    "a field that may be absent",
    "required: true",
    "required: false",
    ["Line.mark: required was true and is false"],
  ],
  [
    "a field outside its oneof",
    "  oneof end {\n    bool open = 5;",
    "  bool open = 5;\n  oneof end {",
    ["Note.open: oneof was end and is not set"],
  ],
  ["a value more", "COLOR_RED = 1;", "COLOR_RED = 1; COLOR_BLUE = 2;", ["Color.blue is new"]],
  [
    "another package",
    "sanguine.v9",
    "sanguine.v8",
    ["file: package was sanguine.v9 and is sanguine.v8"],
  ],
];

for (const [what, from, to, changes] of refused) {
  test(`a frozen protocol refuses ${what}`, () => {
    assert.deepEqual(changed(from, to), changes);
  });
}

test("a frozen protocol accepts new comments and another order", () => {
  assert.deepEqual(changed("// The only message that is sent.", "// Sent once."), []);
  assert.deepEqual(changed("message Mark {}\n", "// Empty.\nmessage Mark {}\n"), []);

  const moved = example
    .replace("message Mark {}\n", "")
    .replace("message Note", "message Mark {}\n\nmessage Note");

  assert.deepEqual(changesSince(readSchema(example), readSchema(moved)), []);
});

const changesOrRefusal = (source: string): ReadonlyArray<string> => {
  try {
    return changesSince(readSchema(v1), readSchema(source));
  } catch (error) {
    return [`cannot be read: ${String(error)}`];
  }
};

test("no number and no flag of protocol 1 can change once it is frozen", () => {
  const code = v1.replaceAll(/\/\/.*/gu, (comment) => " ".repeat(comment.length));
  const accepted: Array<string> = [];
  let compared = 0;

  for (const { 0: word, index } of code.matchAll(/\b(?:\d+|true)\b/gu)) {
    const others = word === "true" ? ["false"] : [`${Number(word) + 1}`, `${Number(word) - 1}`];

    for (const other of others) {
      const changes = changesOrRefusal(
        code.slice(0, index) + other + code.slice(index + word.length),
      );

      if (changes.length === 0) {
        accepted.push(`line ${code.slice(0, index).split("\n").length}: ${word} to ${other}`);
      }

      compared += changes.some((change) => change.includes(" was ")) ? 1 : 0;
    }
  }

  assert.deepEqual(accepted, []);
  assert.ok(compared > 200, `only ${compared} were compared`);
});

let folder = "";

const run = async (command: string): Promise<{ readonly code: number; readonly said: string }> =>
  new Promise((done) => {
    const main = join(root, "tools/schema/src/main.ts");

    execFile(process.execPath, [main, command, folder], (error, _, said) => {
      done({ code: error === null ? 0 : Number(error.code), said });
    });
  });

const edit = async (from: string, to: string): Promise<void> => {
  const source = v1.replace(from, to);
  assert.notEqual(source, v1);
  await writeFile(join(folder, "proto/v1/sanguine.proto"), source);
  assert.equal((await run("generate")).code, 0);
};

beforeAll(async () => {
  folder = await mkdtemp(join(tmpdir(), "sanguine-frozen-"));
  await cp(join(root, "proto/v1"), join(folder, "proto/v1"), { recursive: true });
});

afterAll(async () => {
  await rm(folder, { recursive: true });
});

test("the check fails after a freeze and not before", async () => {
  await edit("max_items: 100000", "max_items: 99999");
  assert.deepEqual(await run("check"), { code: 0, said: "" });

  await edit("Protocol 1.", "Protocol one.");
  assert.equal((await run("freeze")).code, 0);
  assert.deepEqual(await run("check"), { code: 0, said: "" });

  for (const limit of [99_999, 100_001]) {
    await edit("max_items: 100000", `max_items: ${limit}`);
    assert.equal((await run("freeze")).code, 0);

    assert.deepEqual(await run("check"), {
      code: 1,
      said: `proto/v1/sanguine.proto is frozen. CoreInput: max_items was 100000 and is ${limit}\nPut the change into a new protocol version.\n`,
    });
  }

  await rm(join(folder, "proto/v1"), { recursive: true });
  const { code, said } = await run("check");
  assert.equal(code, 1);
  assert.match(said, /proto\/v1\/sanguine\.proto is frozen\. the file is gone/u);
});
