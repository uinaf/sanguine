import assert from "node:assert/strict";
import { execFile } from "node:child_process";
import { mkdir, mkdtemp, readFile, rm, writeFile } from "node:fs/promises";
import { tmpdir } from "node:os";
import { dirname, join, resolve } from "node:path";
import { test } from "vite-plus/test";
import { readSchema } from "../src/model.ts";
import { tokensOf } from "../src/tokens.ts";

const root = resolve(import.meta.dirname, "../../..");
const V1 = "proto/v1/sanguine.proto";
const LIMITS = "proto/limits.proto";
const SLOW = { timeout: 60_000 };

interface Result {
  readonly code: number;
  readonly said: string;
  readonly failed: string;
}

class Workspace {
  readonly folder: string;

  constructor(folder: string) {
    this.folder = folder;
  }

  async tool(command: string): Promise<Result> {
    const main = join(root, "tools/schema/src/main.ts");

    return new Promise((done) => {
      execFile(process.execPath, [main, command, this.folder], (error, said, failed) => {
        done({ code: error === null ? 0 : Number(error.code), said, failed });
      });
    });
  }

  async generate(): Promise<void> {
    const { code, failed } = await this.tool("generate");
    assert.equal(code, 0, failed);
  }

  async edit(path: string, from: string, to: string): Promise<void> {
    const old = await readFile(join(this.folder, path), "utf8");
    const now = old.replace(from, () => to);
    assert.notEqual(now, old, `${path} has no ${from}`);
    await writeFile(join(this.folder, path), now);
  }

  async write(path: string, text: string): Promise<void> {
    await mkdir(dirname(join(this.folder, path)), { recursive: true });
    await writeFile(join(this.folder, path), text);
  }

  async check(): Promise<Result> {
    await this.generate();

    return this.tool("check");
  }
}

const LIMITS_FILE = `syntax = "proto3";
package sanguine.limits;
import "google/protobuf/descriptor.proto";
message MessageLimits {
  uint32 max_bytes = 1;
  uint32 max_items = 6;
}
extend google.protobuf.MessageOptions {
  MessageLimits message = 50000;
}
`;

const NOTE = `// A small protocol that no other work changes.
syntax = "proto3";
package sanguine.v1;

import "limits.proto";

message Note {
  option (sanguine.limits.message) = {root: true, max_bytes: 4096, max_depth: 2, max_items: 20};
  string id = 1 [(sanguine.limits.field) = {min_bytes: 1, max_bytes: 64}];
  // Not zero.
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

const CORE = "proto/internal/core.proto";

const CORE_FILE = `syntax = "proto3";
package sanguine.core;
import "limits.proto";
import "v1/sanguine.proto";
message Input {
  option (sanguine.limits.message) = {root: true, max_bytes: 9000, max_depth: 3, max_items: 30};
  sanguine.v1.Note note = 1;
  sanguine.v1.Color color = 2;
  repeated bytes notes = 3 [(sanguine.limits.field) = {max_bytes: 4096, max_count: 2, encodes: "sanguine.v1.Note"}];
  repeated Inside inside = 4 [(sanguine.limits.field) = {max_count: 3}];
}
message Inside {
  Way way = 1;
}
enum Way {
  WAY_UNSPECIFIED = 0;
}
`;

const V2 = `syntax = "proto3";
package sanguine.v2;
import "limits.proto";
message Note {
  option (sanguine.limits.message) = {root: true, max_bytes: 9, max_depth: 1};
}
`;

const inWorkspace = async (work: (at: Workspace) => Promise<void>): Promise<void> => {
  const folder = await mkdtemp(join(tmpdir(), "sanguine-protocol-"));

  try {
    const at = new Workspace(folder);
    await at.write(LIMITS, LIMITS_FILE);
    await at.write(V1, NOTE);
    await work(at);
  } finally {
    await rm(folder, { recursive: true });
  }
};

for (const [what, comment] of [
  ["that readers end differently", "/*/ bool more = 1; /**/"],
  ["that is harmless", "/* empty */"],
] as const) {
  test.concurrent(`a block comment ${what} is refused`, SLOW, async () => {
    await inWorkspace(async (at) => {
      for (const path of [V1, LIMITS]) {
        const source = path === LIMITS ? LIMITS_FILE : NOTE;
        await at.write(path, source.replace("\n}", `\n${comment}}`));

        for (const command of ["generate", "check"]) {
          const { code, failed } = await at.tool(command);
          assert.equal(code, 1);
          assert.match(failed, /proto\/\S+\.proto: .*line \d+: write comments with \/\//u);
          assert.ok(failed.includes(path), failed);
        }

        await at.write(path, source);
      }

      assert.deepEqual(await at.check(), { code: 0, said: "", failed: "" });
    });
  });
}

const parts: ReadonlyArray<readonly [string, (at: Workspace) => Promise<void>, RegExp]> = [
  [
    "a protocol without the import of its limits",
    async (at) => at.edit(V1, 'import "limits.proto";', ""),
    /must import limits\.proto and nothing else/u,
  ],
  [
    "one more imported file",
    async (at) => {
      await at.write(
        "proto/v1/more.proto",
        'syntax = "proto3"; package sanguine.v1; message More {}',
      );
      await at.edit(V1, 'import "limits.proto";', 'import "limits.proto"; import "v1/more.proto";');
    },
    /proto\/v1\/more\.proto: a protocol is one file/u,
  ],
  [
    "an import of a file that is not there",
    async (at) =>
      at.edit(V1, 'import "limits.proto";', 'import "limits.proto"; import "more.proto";'),
    /must import limits\.proto and nothing else/u,
  ],
  [
    "a folder v2 with the package of v1",
    async (at) => at.write("proto/v2/sanguine.proto", V2.replace("sanguine.v2", "sanguine.v1")),
    /proto\/v2\/sanguine\.proto: its package must be sanguine\.v2/u,
  ],
];

for (const [what, change, why] of parts) {
  test.concurrent(`${what} is refused`, SLOW, async () => {
    await inWorkspace(async (at) => {
      await change(at);
      const { code, failed } = await at.tool("check");
      assert.equal(code, 1);
      assert.match(failed, why);
      assert.match((await at.tool("generate")).failed, why);
    });
  });
}

test("a comment sign in a string is text, and a quote in a comment is not", () => {
  const texts = tokensOf(`a = "// \\" /*"; // "\n'*/' // '\nb`).map(({ text }) => text);
  assert.deepEqual(texts, ["a", "=", String.raw`"// \" /*"`, ";", "'*/'", "b"]);
});

const odd: ReadonlyArray<readonly [string, RegExp]> = [
  ['a "b', /a string does not end/u],
  ["a 'b\nc'", /a string does not end/u],
  ['a "b\\', /a string does not end/u],
  ['a "b\\\nc" d "e"', /a string does not end/u],
  ["a /* b */", /write comments with \/\//u],
  ["a// b", /the generator reads this in another way/u],
  ["a\u00a0b", /the generator reads this in another way/u],
  ["\ufeffa", /the generator reads this in another way/u],
  ["a\u2028b", /the generator reads this in another way/u],
];

for (const [source, why] of odd) {
  test(`${JSON.stringify(source)} is refused`, () => {
    assert.throws(() => tokensOf(source), why);
  });
}

test("comments can come before the syntax", () => {
  assert.equal(readSchema(NOTE).package, "sanguine.v1");
  const why = /must start with proto3 syntax/u;
  assert.throws(() => readSchema(NOTE.replace("proto3", "proto2")), why);
  assert.throws(() => readSchema(NOTE.replace('syntax = "proto3";', "")), why);
});

const readCore = (source: string) =>
  readSchema(source, { schema: readSchema(NOTE), version: "v1" });

test("an enum skips a number only when it reserves it", () => {
  const skips = CORE_FILE.replace("WAY_UNSPECIFIED = 0;", "WAY_UNSPECIFIED = 0; WAY_UP = 2;");
  const reserves = skips.replace("WAY_UP", "reserved 1; WAY_UP");

  assert.throws(() => readCore(skips), /Way: has no value 1, so it needs "reserved 1;"/u);
  assert.deepEqual(
    readCore(reserves)
      .enums.find(({ name }) => name === "Way")
      ?.values.map(({ number }) => number),
    [0, 2],
  );
});

const withCore = async (work: (at: Workspace) => Promise<void>): Promise<void> => {
  await inWorkspace(async (at) => {
    await at.write(CORE, CORE_FILE);
    await work(at);
  });
};

const MARK = "message Mark {}";
const NOT_FOR_PROTOCOLS = "is internal, so no protocol may refer to it";

const references: ReadonlyArray<readonly [string, string, string, string]> = [
  ...["sanguine.core.Inside", ".sanguine.core.Inside", "core.Inside", "sanguine.core.Way"].map(
    (name) =>
      [
        `a field of the type ${name}`,
        MARK,
        `message Mark { ${name} inside = 1; }`,
        `Mark.inside: ${name} ${NOT_FOR_PROTOCOLS}`,
      ] as const,
  ),
  [
    "a list of internal messages",
    MARK,
    "message Mark { repeated sanguine.core.Inside all = 1 [(sanguine.limits.field) = {max_count: 1}]; }",
    `Mark.all: sanguine.core.Inside ${NOT_FOR_PROTOCOLS}`,
  ],
  [
    "a choice of an internal message",
    MARK,
    "message Mark { oneof kind { sanguine.core.Inside one = 1; } }",
    `Mark.one: sanguine.core.Inside ${NOT_FOR_PROTOCOLS}`,
  ],
  [
    "bytes that hold an internal message",
    MARK,
    'message Mark { bytes one = 1 [(sanguine.limits.field) = {max_bytes: 9000, encodes: "sanguine.core.Input"}]; }',
    `Mark.one: sanguine.core.Input ${NOT_FOR_PROTOCOLS}`,
  ],
  [
    "an internal message without its package",
    MARK,
    "message Mark { Inside inside = 1; }",
    "Mark.inside: the type Inside is not supported",
  ],
  [
    "an import of the internal file",
    'import "limits.proto";',
    'import "limits.proto"; import "internal/core.proto";',
    `${V1}: must import limits.proto and nothing else`,
  ],
];

for (const [what, from, to, why] of references) {
  test.concurrent(`a protocol with ${what} is refused`, SLOW, async () => {
    await withCore(async (at) => {
      await at.generate();
      await at.edit(V1, from, to);

      for (const command of ["generate", "check"]) {
        const { code, failed } = await at.tool(command);
        assert.equal(code, 1);
        assert.ok(failed.includes(why), failed);
      }
    });
  });
}

const DESCRIPTOR = 'import "google/protobuf/descriptor.proto";';
const LIMITS_WHY = `${LIMITS}: must import google/protobuf/descriptor.proto and nothing else`;

const problemOf = ({ failed }: Result): string =>
  /(?:^|: )(?<problem>proto\/.+)$/mu.exec(failed)?.groups?.["problem"] ?? "no problem";

for (const line of [
  'import "internal/core.proto";',
  'import public "internal/core.proto";',
  'import  weak\n"internal/core.proto" ;',
  'import "v1/sanguine.proto";',
  'import "google/protobuf/descriptor.proto";',
]) {
  test.concurrent(`limits with one more line are refused: ${line}`, SLOW, async ({ expect }) => {
    await withCore(async (at) => {
      await at.edit(LIMITS, DESCRIPTOR, `${DESCRIPTOR}\n${line}`);

      for (const command of ["generate", "check"]) {
        expect(problemOf(await at.tool(command))).toBe(LIMITS_WHY);
      }
    });
  });
}

test.concurrent("the internal file finds its protocol by its imports", SLOW, async ({ expect }) => {
  await withCore(async (at) => {
    await at.write("proto/v2/sanguine.proto", V2);
    await at.edit(
      CORE,
      'import "v1/sanguine.proto";',
      '// import "v2/sanguine.proto";\nimport  "v1/sanguine.proto" ;',
    );

    expect(await at.check()).toEqual({ code: 0, said: "", failed: "" });
  });
});

const internals: ReadonlyArray<readonly [string, string, string, string]> = [
  [
    "another package",
    "package sanguine.core;",
    "package sanguine.v1;",
    `${CORE}: its package must be sanguine.core`,
  ],
  [
    "no protocol",
    'import "v1/sanguine.proto";',
    "",
    `${CORE}: must import one protocol that is there`,
  ],
  [
    "a protocol that is not there",
    'import "v1/sanguine.proto";',
    'import "v2/sanguine.proto";',
    `${CORE}: must import one protocol that is there`,
  ],
  [
    "one more import",
    'import "limits.proto";',
    'import "limits.proto"; import "more.proto";',
    `${CORE}: must import limits.proto, then one protocol and nothing else`,
  ],
  [
    "a name that the protocol has",
    "enum Way {\n  WAY_",
    "enum Mark {\n  MARK_",
    "Mark: is already a name in v1",
  ],
  [
    "another limit for the same encoded message",
    "max_bytes: 4096",
    "max_bytes: 4097",
    "Input.notes: max_bytes must be 4096, as in Note",
  ],
];

for (const [what, from, to, why] of internals) {
  test.concurrent(`an internal file with ${what} is refused`, SLOW, async () => {
    await withCore(async (at) => {
      await at.edit(CORE, from, to);
      const { code, failed } = await at.tool("check");
      assert.equal(code, 1);
      assert.ok(failed.includes(why), failed);
    });
  });
}

for (const path of [
  "proto/v1/node_modules/extra.proto",
  "proto/internal/node_modules/a/extra.proto",
  "proto/node_modules/extra.proto",
]) {
  test.concurrent(`a protocol cannot hide in ${path}`, SLOW, async ({ expect }) => {
    await withCore(async (at) => {
      await at.write(path, NOTE);

      for (const command of ["generate", "check"]) {
        expect(problemOf(await at.tool(command))).toBe(
          `${path}: a protocol is one file, sanguine.proto in the folder of its version`,
        );
      }
    });
  });
}

test.concurrent("installed packages may hold .proto files", SLOW, async ({ expect }) => {
  await withCore(async (at) => {
    for (const folder of ["proto", "proto/effect"]) {
      await at.write(`${folder}/package.json`, "{}");
      await at.write(`${folder}/node_modules/a/extra.proto`, "/* not ours */");
    }

    expect(await at.check()).toEqual({ code: 0, said: "", failed: "" });
  });
});

const left = (...paths: ReadonlyArray<string>): string =>
  paths.map((path) => `${path} comes from no protocol that is there. Delete it.\n`).join("");

test.concurrent("a removed file leaves nothing generated behind", SLOW, async ({ expect }) => {
  await withCore(async (at) => {
    await at.write("proto/v2/sanguine.proto", V2);
    expect((await at.check()).failed).toBe("");

    await rm(join(at.folder, "proto/v2"), { recursive: true });

    const { code, failed } = await at.check();

    expect(failed).toBe(
      left(
        "blood/schema-check/v2.blood",
        "blood/schema/v2.blood",
        "proto/effect/gen/v2.ts",
        "proto/gen/v2.json.ts",
        "proto/gen/v2.messages.ts",
        "proto/gen/v2.schema.json",
        "proto/gen/v2.ts",
        "tools/schema/strict/v2.ts",
      ),
    );
    expect(code).toBe(1);

    await rm(join(at.folder, CORE));
    expect((await at.check()).failed).toContain(
      left("packages/core/gen/core.ts", "proto/effect/gen/v2.ts"),
    );
  });
});

test.concurrent("no other internal file can be there", SLOW, async () => {
  await withCore(async (at) => {
    await at.write("proto/internal/more.proto", CORE_FILE);
    const { code, failed } = await at.tool("check");
    assert.equal(code, 1);
    assert.match(failed, /proto\/internal\/more\.proto: a protocol is one file/u);
  });
});
