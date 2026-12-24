import assert from "node:assert/strict";
import { execFile } from "node:child_process";
import {
  mkdir,
  mkdtemp,
  readdir,
  readFile,
  rename,
  rm,
  symlink,
  writeFile,
} from "node:fs/promises";
import { tmpdir } from "node:os";
import { dirname, join, resolve } from "node:path";
import { test } from "vite-plus/test";
import { readSchema } from "../src/model.ts";
import { firstChange, tokensOf } from "../src/tokens.ts";
import { below, pick, seeded } from "./random.ts";

const root = resolve(import.meta.dirname, "../../..");
const V1 = "proto/v1/sanguine.proto";
const LIMITS = "proto/limits.proto";
const COPY = "proto/frozen/v1/v1/sanguine.proto";
const SLOW = { timeout: 60_000 };
const HINT = "Put the change into a new protocol version.\n";
const NO_RELEASE = "There is no release yet, so there is no released protocol to compare with.\n";

const environment = {
  PATH: process.env["PATH"],
  GIT_CONFIG_GLOBAL: "/dev/null",
  GIT_CONFIG_NOSYSTEM: "1",
  GIT_AUTHOR_NAME: "test",
  GIT_AUTHOR_EMAIL: "test@example.com",
  GIT_COMMITTER_NAME: "test",
  GIT_COMMITTER_EMAIL: "test@example.com",
};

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

  async run(command: string, args: ReadonlyArray<string>, more: object = {}): Promise<Result> {
    return new Promise((done) => {
      const options = { cwd: this.folder, env: { ...environment, ...more } };

      execFile(command, args, options, (error, said, failed) => {
        done({ code: error === null ? 0 : Number(error.code), said, failed });
      });
    });
  }

  async tool(command: string, more: object = {}): Promise<Result> {
    const main = join(root, "tools/schema/src/main.ts");

    return this.run(process.execPath, [main, command, this.folder], more);
  }

  async must(...results: ReadonlyArray<Promise<Result>>): Promise<void> {
    for (const result of results) {
      const { code, failed } = await result;
      assert.equal(code, 0, failed);
    }
  }

  async git(...args: ReadonlyArray<string>): Promise<void> {
    await this.must(this.run("git", args));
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

  async freeze(): Promise<void> {
    await this.must(this.tool("freeze"));
  }

  async release(tag: string): Promise<void> {
    await this.git("add", "-A");
    await this.git("commit", "-q", "--allow-empty", "-m", tag);
    await this.git("tag", "-a", "-m", tag, tag);
  }

  async check(more: object = {}): Promise<Result> {
    await this.must(this.tool("generate"));

    return this.tool("check", more);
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
const ABOUT = `${CORE} is internal: it is never frozen, nothing in it is stored or sent, and no protocol refers to it.\n`;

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
  const folder = await mkdtemp(join(tmpdir(), "sanguine-frozen-"));

  try {
    const at = new Workspace(folder);
    await at.write(LIMITS, LIMITS_FILE);
    await at.write(V1, NOTE);
    await at.git("init", "-q");
    await at.git("remote", "add", "origin", folder);
    await work(at);
  } finally {
    await rm(folder, { recursive: true });
  }
};

const changes: ReadonlyArray<readonly [string, string, string, string, string]> = [
  ["a new number of an option", LIMITS, "max_items = 6", "max_items = 8", "has 8 and had 6"],
  ["a raised limit", V1, "max_count: 10", "max_count: 11", "has 11 and had 10"],
  ["a lowered limit", V1, "max_count: 10", "max_count: 9", "has 9 and had 10"],
  ["a removed limit", V1, ", max_items: 20", "", "has } and had ,"],
  ["another type", V1, "bool open", "sint64 open", "has sint64 and had bool"],
  ["another name", V1, "string text", "string words", "has words and had text"],
  [
    "a name that differs only in case",
    V1,
    "COLOR_RED",
    "COLOR_Red",
    "has COLOR_Red and had COLOR_RED",
  ],
  ["a field more", V1, "message Mark {", "message Mark { bool more = 1;", "has bool and had }"],
  [
    "a reserved number",
    V1,
    "message Mark {",
    "message Mark { reserved 7;",
    "has reserved and had }",
  ],
  [
    "an option of the file",
    V1,
    "message Note {",
    'option java_package = "a"; message Note {',
    "has option and had message",
  ],
  [
    "an option of an enum",
    V1,
    "enum Color {",
    "enum Color { option deprecated = true;",
    "has option and had COLOR_UNSPECIFIED",
  ],
  [
    "an option of an enum value",
    V1,
    "COLOR_RED = 1;",
    "COLOR_RED = 1 [deprecated = true];",
    "has [ and had ;",
  ],
  [
    "another order",
    V1,
    "  Color color = 4;\n  oneof end {\n    bool open = 5;\n    Line last = 6;\n  }\n",
    "  oneof end {\n    bool open = 5;\n    Line last = 6;\n  }\n  Color color = 4;\n",
    "has oneof and had Color",
  ],
];

for (const [what, path, from, to, why] of changes) {
  test.concurrent(`a frozen protocol refuses ${what}`, SLOW, async () => {
    await inWorkspace(async (at) => {
      await at.freeze();
      assert.deepEqual(await at.check(), { code: 0, said: NO_RELEASE, failed: "" });

      await at.edit(path, from, to);
      const { code, failed } = await at.check();
      assert.equal(code, 1);
      assert.ok(failed.startsWith(`${path} is frozen with v1: line `), failed);
      assert.ok(failed.endsWith(` ${why}\n${HINT}`), failed);
    });
  });
}

test.concurrent(
  "the check names a limit that changed after the freeze",
  SLOW,
  async ({ expect }) => {
    await inWorkspace(async (at) => {
      await at.freeze();
      await at.edit(V1, "max_count: 10", "max_count: 11");

      const { code, failed } = await at.check();

      expect(failed.split("\n")[0] || "the check passes").toBe(
        `${V1} is frozen with v1: line 12 has 11 and had 10`,
      );
      expect(code).toBe(1);
    });
  },
);

test.concurrent("a frozen protocol accepts comments and white space everywhere", SLOW, async () => {
  await inWorkspace(async (at) => {
    await at.freeze();

    for (const [path, source] of [
      [V1, NOTE],
      [LIMITS, LIMITS_FILE],
    ] as const) {
      const words = tokensOf(source).map(({ text }) => text);
      const lines = words.join(" ").replaceAll(" . ", ".").split(" ");
      await at.write(path, `// license\r\n${lines.join(" // \"a */\r\n\t// b's\n")}\n// end`);
    }

    assert.deepEqual(await at.check(), { code: 0, said: NO_RELEASE, failed: "" });
  });
});

for (const [what, comment] of [
  ["that readers end differently", "/*/ bool more = 1; /**/"],
  ["that is harmless", "/* empty */"],
] as const) {
  test.concurrent(`a block comment ${what} is refused, frozen or not`, SLOW, async () => {
    await inWorkspace(async (at) => {
      await at.freeze();

      for (const path of [V1, LIMITS, COPY]) {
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

      assert.deepEqual(await at.check(), { code: 0, said: NO_RELEASE, failed: "" });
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
  test.concurrent(`${what} is refused, frozen or not`, SLOW, async () => {
    await inWorkspace(async (at) => {
      await change(at);
      const open = await at.tool("check");
      assert.equal(open.code, 1);
      assert.match(open.failed, why);
      assert.match((await at.tool("generate")).failed, why);
    });

    await inWorkspace(async (at) => {
      await at.freeze();
      await change(at);
      const { code, failed } = await at.tool("check");
      assert.equal(code, 1);
      assert.match(failed, why);
    });
  });
}

test.concurrent(
  "a protocol can change until it is frozen, and a second freeze does not help",
  SLOW,
  async () => {
    await inWorkspace(async (at) => {
      await at.edit(V1, "max_items: 20", "max_items: 19");
      assert.equal((await at.check()).code, 0);

      await at.freeze();
      await at.edit(V1, "max_items: 19", "max_items: 20");
      await at.freeze();
      assert.equal((await at.check()).code, 1);
    });
  },
);

test.concurrent("a new version does not touch the frozen one", SLOW, async () => {
  await inWorkspace(async (at) => {
    await at.freeze();
    await at.release("v1.0.0");
    await at.write("proto/v2/sanguine.proto", V2);
    assert.equal((await at.check()).failed, "");
    await at.freeze();
    assert.equal((await at.check()).failed, "");
    await at.edit("proto/v2/sanguine.proto", "max_bytes: 9", "max_bytes: 8");
    assert.match(
      (await at.check()).failed,
      /^proto\/v2\/sanguine\.proto is frozen with v2: line 5 /u,
    );
  });
});

const copies: ReadonlyArray<readonly [string, (at: Workspace) => Promise<void>, string]> = [
  [
    "a file less in the frozen copy",
    async (at) => rm(join(at.folder, "proto/frozen/v1/limits.proto")),
    "proto/frozen/v1/limits.proto is gone",
  ],
  [
    "a file more in the frozen copy",
    async (at) => at.write("proto/frozen/v1/more.proto", ""),
    "proto/frozen/v1 holds more than the files of one protocol",
  ],
  [
    "a file next to the frozen copies",
    async (at) => at.write("proto/frozen/v1.proto", ""),
    "proto/frozen/v1.proto holds more than the files of one protocol",
  ],
  [
    "a link instead of a frozen copy",
    async (at) => {
      await rm(join(at.folder, COPY));
      await symlink(join(at.folder, V1), join(at.folder, COPY));
    },
    "proto/frozen/v1 holds more than the files of one protocol",
  ],
  [
    "a frozen protocol that is gone",
    async (at) => rm(join(at.folder, "proto/v1"), { recursive: true }),
    "proto/v1/sanguine.proto is frozen with v1: it is gone",
  ],
];

for (const [what, change, problem] of copies) {
  test.concurrent(`${what} is refused`, SLOW, async () => {
    await inWorkspace(async (at) => {
      await at.freeze();
      await change(at);
      assert.deepEqual(await at.check(), {
        code: 1,
        said: NO_RELEASE,
        failed: `${problem}\n${HINT}`,
      });
    });
  });
}

const released: ReadonlyArray<readonly [string, (at: Workspace) => Promise<void>, RegExp]> = [
  [
    "a change in the protocol and in its frozen copy",
    async (at) => {
      await at.edit(V1, "max_items: 20", "max_items: 21");
      await at.edit(COPY, "max_items: 20", "max_items: 21");
    },
    /^refs\/tags\/v1\.0\.0 released proto\/frozen\/v1\/v1\/sanguine\.proto: line \d+ has 21 and had 20\n/u,
  ],
  [
    "a protocol that is deleted with its frozen copy",
    async (at) => {
      await rm(join(at.folder, "proto/v1"), { recursive: true });
      await rm(join(at.folder, "proto/frozen"), { recursive: true });
    },
    /^refs\/tags\/v1\.0\.0 released proto\/frozen\/v1\/limits\.proto: it is not there\nrefs\/tags\/v1\.0\.0 released proto\/frozen\/v1\/v1\/sanguine\.proto: it is not there\n/u,
  ],
  [
    "a protocol that is renamed with its frozen copy",
    async (at) => {
      await rename(join(at.folder, "proto/v1"), join(at.folder, "proto/v2"));
      await rename(join(at.folder, "proto/frozen/v1/v1"), join(at.folder, "proto/frozen/v1/v2"));
      await rename(join(at.folder, "proto/frozen/v1"), join(at.folder, "proto/frozen/v2"));
      await at.edit("proto/v2/sanguine.proto", "sanguine.v1", "sanguine.v2");
      await at.edit("proto/frozen/v2/v2/sanguine.proto", "sanguine.v1", "sanguine.v2");
    },
    /^refs\/tags\/v1\.0\.0 released proto\/frozen\/v1\/limits\.proto: it is not there\n/u,
  ],
];

for (const [what, change, why] of released) {
  test.concurrent(`after a release, ${what} is refused`, SLOW, async () => {
    await inWorkspace(async (at) => {
      await at.freeze();
      await at.release("v1.0.0");
      const said = "Compared the frozen protocols with 1 releases.\n";
      assert.deepEqual(await at.check(), { code: 0, said, failed: "" });

      await change(at);
      const later = await at.check();
      assert.equal(later.code, 1);
      assert.match(later.failed, why);

      await at.release("v1.0.1");
      assert.equal((await at.check()).code, 1);
    });
  });
}

test.concurrent(
  "a release without a frozen protocol fails until it is frozen as released",
  SLOW,
  async () => {
    await inWorkspace(async (at) => {
      await at.release("@sanguine.build/client@0.1.0");
      const { code, failed } = await at.check();
      assert.equal(code, 1);
      assert.match(
        failed,
        /^refs\/tags\/@sanguine\.build\/client@0\.1\.0 released proto\/frozen\/v1\/limits\.proto: it is not there\n/u,
      );

      await at.freeze();
      assert.equal((await at.check()).failed, "");
    });
  },
);

test.concurrent(
  "a release with an open v2 fails until v2 is frozen as released",
  SLOW,
  async () => {
    await inWorkspace(async (at) => {
      await at.freeze();
      await at.write("proto/v2/sanguine.proto", V2);
      await at.release("v1.0.0");

      assert.equal(
        (await at.check()).failed,
        `refs/tags/v1.0.0 released proto/frozen/v2/limits.proto: it is not there\nrefs/tags/v1.0.0 released proto/frozen/v2/v2/sanguine.proto: it is not there\n${HINT}`,
      );

      await at.edit("proto/v2/sanguine.proto", "max_bytes: 9", "max_bytes: 8");
      await at.freeze();

      assert.equal(
        (await at.check()).failed,
        `refs/tags/v1.0.0 released proto/frozen/v2/v2/sanguine.proto: line 5 has 8 and had 9\n${HINT}`,
      );

      await rm(join(at.folder, "proto/frozen/v2"), { recursive: true });
      await at.edit("proto/v2/sanguine.proto", "max_bytes: 8", "max_bytes: 9");
      await at.freeze();
      assert.equal((await at.check()).failed, "");
    });
  },
);

const badTags: ReadonlyArray<readonly [string, (at: Workspace) => Promise<void>, RegExp]> = [
  [
    "only a frozen limits.proto",
    async (at) => {
      await at.write("proto/frozen/v1/limits.proto", LIMITS_FILE);
      await at.release("v1.0.0");
      await at.edit(V1, "max_items: 20", "max_items: 21");
      await at.freeze();
      await at.write(COPY, NOTE.replace("max_items: 20", "max_items: 21"));
    },
    /^refs\/tags\/v1\.0\.0 released proto\/frozen\/v1\/v1\/sanguine\.proto: line 8 has 21 and had 20\nPut/u,
  ],
  [
    "a frozen copy that differs from its live file",
    async (at) => {
      await at.freeze();
      await at.edit(V1, "max_items: 20", "max_items: 21");
      await at.release("v1.0.0");
      await at.edit(COPY, "max_items: 20", "max_items: 21");
    },
    /^refs\/tags\/v1\.0\.0 released proto\/frozen\/v1\/v1\/sanguine\.proto beside another live file: line 8 has 21 and had 20\nPut/u,
  ],
  [
    "a frozen copy without its live file",
    async (at) => {
      await at.freeze();
      await rm(join(at.folder, V1));
      await at.release("v1.0.0");
      await at.write(V1, NOTE);
    },
    /^refs\/tags\/v1\.0\.0 released proto\/frozen\/v1\/v1\/sanguine\.proto beside another live file: it is not there\nPut/u,
  ],
  [
    "a protocol without its limits",
    async (at) => {
      await at.freeze();
      await rm(join(at.folder, LIMITS));
      await rm(join(at.folder, "proto/frozen/v1/limits.proto"));
      await at.release("v1.0.0");
      await at.write(LIMITS, LIMITS_FILE);
      await at.write("proto/frozen/v1/limits.proto", LIMITS_FILE);
    },
    /^refs\/tags\/v1\.0\.0 released v1 without proto\/limits\.proto\nPut/u,
  ],
];

for (const [what, make, why] of badTags) {
  test.concurrent(`a release with ${what} fails`, SLOW, async () => {
    await inWorkspace(async (at) => {
      await make(at);
      assert.match((await at.check()).failed, why);
    });
  });
}

test.concurrent("a tag without a protocol passes and says so", SLOW, async () => {
  await inWorkspace(async (at) => {
    await at.git("commit", "-q", "--allow-empty", "-m", "start");
    await at.git("tag", "bookmark");

    const said = "refs/tags/bookmark has no protocol, so there is nothing to compare.\n";
    assert.deepEqual(await at.check(), { code: 0, said: `${said}${NO_RELEASE}`, failed: "" });
  });
});

test.concurrent("a missing tag of origin fails in CI and warns elsewhere", SLOW, async () => {
  await inWorkspace(async (origin) => {
    await origin.freeze();
    await origin.release("v1.0.0");

    await inWorkspace(async (at) => {
      const missing = "refs/tags/v1.0.0 of origin is not in this checkout, so fetch the tags\n";
      const warning = "Warning: this check may have missed a release.\n";
      const inCi = { GITHUB_ACTIONS: "true" };
      await at.git("remote", "set-url", "origin", origin.folder);
      await at.freeze();

      assert.deepEqual(await at.check(), {
        code: 0,
        said: NO_RELEASE,
        failed: `${warning}${missing}`,
      });

      assert.deepEqual(await at.check(inCi), {
        code: 1,
        said: NO_RELEASE,
        failed: `${missing}${HINT}`,
      });

      await at.git("fetch", "-q", "--depth=1", "origin", "+refs/tags/*:refs/tags/*");
      const said = "Compared the frozen protocols with 1 releases.\n";
      assert.deepEqual(await at.check(inCi), { code: 0, said, failed: "" });
      assert.deepEqual(await at.check(), { code: 0, said, failed: "" });

      await rm(join(origin.folder, ".git"), { recursive: true });
      const offline = await at.check();
      assert.equal(offline.code, 0);
      assert.ok(offline.failed.startsWith(`${warning}Could not ask origin for its tags: `));
      assert.equal((await at.check(inCi)).code, 1);
    });
  });
});

test.concurrent("the check fails where there is no Git", SLOW, async () => {
  await inWorkspace(async (at) => {
    await rm(join(at.folder, ".git"), { recursive: true });
    assert.match((await at.check()).failed, /not a git repository/u);
  });
});

for (const path of [V1, LIMITS]) {
  test.concurrent(`no word or sign of ${path} can go, change or move`, SLOW, async () => {
    const source = await readFile(join(root, path), "utf8");
    const words = tokensOf(source).map(({ text }) => text);
    const missed: Array<string> = [];

    for (const [index, word] of words.entries()) {
      const next = words[index + 1] ?? "";

      const other =
        index % 3 === 0 || next === word || next === ""
          ? words.toSpliced(index, 1)
          : index % 3 === 1
            ? words.toSpliced(index, 1, `${word}x`)
            : words.toSpliced(index, 2, next, word);

      if (firstChange(source, other.join(" ")) === undefined) {
        missed.push(`${index}: ${word}`);
      }
    }

    assert.ok(words.length > 100);
    assert.deepEqual(missed, []);
    assert.equal(firstChange(source, words.join(" ")), undefined);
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

const meaning = (source: string): string =>
  JSON.stringify(readSchema(source)).replaceAll(/,"comment":"(?:\\.|[^"\\])*"/gu, "");

const PIECES = [
  "/",
  ...String.raw`*"'\;{}[]=.,-+#`.split(""),
  ..."\r\n\t \v\f\u00a0\u2028\ufeff".split(""),
  "//",
  "/*",
  "*/",
  "/*/",
  "/**/",
  "// x\n",
  "x",
  "7",
  "bool more = 7;",
  "\\\n",
] as const;

test("what the freeze takes for the same protocol, the generator does too", SLOW, () => {
  const random = seeded(23);
  const seen = { same: 0, changed: 0, refused: 0, unread: 0 };
  const same = meaning(NOTE);

  for (let round = 0; round < 40_000; round += 1) {
    let source = NOTE;

    for (let count = 1 + below(random, 4); count > 0; count -= 1) {
      const at = below(random, source.length + 1);
      source = `${source.slice(0, at)}${pick(random, PIECES)}${source.slice(at)}`;
    }

    let change: string | undefined;

    try {
      change = firstChange(NOTE, source);
    } catch {
      seen.refused += 1;
      continue;
    }

    if (change !== undefined) {
      seen.changed += 1;
      continue;
    }

    let read: string;

    try {
      read = meaning(source);
    } catch {
      seen.unread += 1;
      continue;
    }

    seen.same += 1;
    assert.equal(read, same, JSON.stringify(source));
  }

  assert.ok(
    Math.min(seen.same, seen.changed, seen.refused) > 1000 && seen.unread < seen.same / 5,
    JSON.stringify(seen),
  );
});

test("a file that goes on after its frozen end, or ends before it, has changed", () => {
  assert.equal(firstChange("a", "a // c\nb"), "line 2 has b and had nothing more");
  assert.equal(firstChange("a\nb", "a"), "line 1 has nothing more and had b");
});

test.concurrent("every release is compared, not only the first one", SLOW, async () => {
  await inWorkspace(async (at) => {
    const change = async (from: string, to: string): Promise<void> => {
      await at.edit(V1, from, to);
      await at.edit(COPY, from, to);
    };

    await at.freeze();
    await at.release("v1.0.0");
    await change("max_items: 20", "max_items: 21");
    await at.release("v1.0.1");
    await change("max_items: 21", "max_items: 20");

    assert.match(
      (await at.check()).failed,
      /^refs\/tags\/v1\.0\.1 released proto\/frozen\/v1\/v1\/sanguine\.proto: line \d+ has 20 and had 21\nPut/u,
    );
  });
});

test.concurrent(
  "a freeze that stopped halfway fails the check and can run again",
  SLOW,
  async () => {
    await inWorkspace(async (at) => {
      await at.write("proto/frozen/v1.part/limits.proto", "old");
      await at.write("proto/frozen/v1.part/more.proto", "old");

      assert.equal(
        (await at.check()).failed,
        `proto/frozen/v1.part holds more than the files of one protocol\n${HINT}`,
      );

      await at.freeze();
      assert.equal((await at.check()).failed, "");
    });
  },
);

test.concurrent("a freeze does not fill a gap in a frozen copy", SLOW, async () => {
  await inWorkspace(async (at) => {
    await at.freeze();
    await rm(join(at.folder, COPY));
    await at.freeze();
    assert.equal((await at.check()).failed, `${COPY} is gone\n${HINT}`);
  });
});

const withCore = async (work: (at: Workspace) => Promise<void>): Promise<void> => {
  await inWorkspace(async (at) => {
    await at.write(CORE, CORE_FILE);
    await work(at);
  });
};

test.concurrent(
  "the internal file can change after a freeze and a release, and the check says so",
  SLOW,
  async () => {
    await withCore(async (at) => {
      assert.deepEqual(await at.check(), { code: 0, said: `${ABOUT}${NO_RELEASE}`, failed: "" });
      await at.freeze();
      const frozen = await readdir(join(at.folder, "proto/frozen/v1"), { recursive: true });
      assert.deepEqual(frozen.toSorted(), ["limits.proto", "v1", "v1/sanguine.proto"]);
      await at.release("v1.0.0");
      await at.edit(CORE, "Way way = 1;", "bool other = 7;");
      await at.edit(CORE, "enum Way {\n  WAY_UNSPECIFIED = 0;\n}\n", "");
      await at.edit(CORE, "max_items: 30", "max_items: 31");
      const said = `${ABOUT}Compared the frozen protocols with 1 releases.\n`;
      assert.deepEqual(await at.check(), { code: 0, said, failed: "" });

      await at.edit(V1, "max_items: 20", "max_items: 21");
      const later = await at.check();
      assert.equal(later.code, 1);
      assert.match(later.failed, /^proto\/v1\/sanguine\.proto is frozen with v1: line /u);
    });
  },
);

test.concurrent("a frozen copy of the internal file is refused", SLOW, async () => {
  await withCore(async (at) => {
    await at.freeze();
    await at.write("proto/frozen/v1/internal/core.proto", CORE_FILE);
    const { code, failed } = await at.check();
    assert.equal(code, 1);
    assert.equal(failed, `proto/frozen/v1 holds more than the files of one protocol\n${HINT}`);
  });
});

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
      await at.must(at.tool("generate"));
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

test.concurrent(
  "the limits cannot bring the internal file into a release",
  SLOW,
  async ({ expect }) => {
    await withCore(async (at) => {
      await at.must(at.tool("generate"));
      await at.edit(LIMITS, DESCRIPTOR, `${DESCRIPTOR}\nimport public "internal/core.proto";`);

      expect(problemOf(await at.tool("freeze"))).toBe(LIMITS_WHY);
      expect(await readdir(join(at.folder, "proto"))).not.toContain("frozen");

      for (const path of ["limits.proto", "v1/sanguine.proto"]) {
        const source = await readFile(join(at.folder, "proto", path), "utf8");
        await at.write(`proto/frozen/v1/${path}`, source);
      }

      await at.release("v1.0.0");
      await at.edit(CORE, "max_items: 30", "max_items: 31");

      expect(problemOf(await at.tool("generate"))).toBe(LIMITS_WHY);
      expect(problemOf(await at.tool("check"))).toBe(LIMITS_WHY);
    });
  },
);

for (const line of [
  'import "internal/core.proto";',
  'import  weak\n"internal/core.proto" ;',
  'import "v1/sanguine.proto";',
  'import "google/protobuf/descriptor.proto";',
]) {
  test.concurrent(`limits with one more line are refused: ${line}`, SLOW, async ({ expect }) => {
    await withCore(async (at) => {
      await at.edit(LIMITS, DESCRIPTOR, `${DESCRIPTOR}\n${line}`);

      for (const command of ["generate", "check", "freeze"]) {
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

    expect(await at.check()).toEqual({ code: 0, said: `${ABOUT}${NO_RELEASE}`, failed: "" });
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

      for (const command of ["generate", "check", "freeze"]) {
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

    expect(await at.check()).toEqual({ code: 0, said: `${ABOUT}${NO_RELEASE}`, failed: "" });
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
