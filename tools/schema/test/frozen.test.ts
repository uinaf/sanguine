import assert from "node:assert/strict";
import { execFile } from "node:child_process";
import { cp, mkdir, mkdtemp, readFile, rename, rm, symlink, writeFile } from "node:fs/promises";
import { tmpdir } from "node:os";
import { dirname, join, resolve } from "node:path";
import { test } from "vite-plus/test";
import { readSchema } from "../src/model.ts";
import { firstChange, tokensOf } from "../src/tokens.ts";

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

const inWorkspace = async (work: (at: Workspace) => Promise<void>): Promise<void> => {
  const folder = await mkdtemp(join(tmpdir(), "sanguine-frozen-"));

  try {
    await cp(join(root, "proto/v1"), join(folder, "proto/v1"), { recursive: true });
    await cp(join(root, LIMITS), join(folder, LIMITS));
    const at = new Workspace(folder);
    await at.git("init", "-q");
    await work(at);
  } finally {
    await rm(folder, { recursive: true });
  }
};

const V2 = `syntax = "proto3";
package sanguine.v2;
import "limits.proto";
message Note {
  option (sanguine.limits.message) = {root: true, max_bytes: 9, max_depth: 1};
}
`;

const changes: ReadonlyArray<readonly [string, string, string, string, string]> = [
  [
    "a new number of an option in limits.proto",
    LIMITS,
    "uint32 max_items = 6;",
    "uint32 max_items = 8;",
    "has 8 and had 6",
  ],
  [
    "another name of an enum value that differs only in case",
    V1,
    "DROP_REASON_FORGET",
    "DROP_REASON_Forget",
    "has DROP_REASON_Forget and had DROP_REASON_FORGET",
  ],
  [
    "a reserved number",
    V1,
    "message Done {}",
    "message Done { reserved 7; }",
    "has reserved and had }",
  ],
  [
    "an option of the file",
    V1,
    'import "limits.proto";',
    'import "limits.proto";\noption java_package = "a";',
    "has option and had message",
  ],
  [
    "an option of an enum",
    V1,
    "enum DropReason {",
    "enum DropReason { option deprecated = true;",
    "has option and had DROP_REASON_UNSPECIFIED",
  ],
  [
    "an option of an enum value",
    V1,
    "DROP_REASON_FORGET = 1;",
    "DROP_REASON_FORGET = 1 [deprecated = true];",
    "has [ and had ;",
  ],
  ["a raised limit", V1, "max_items: 100000", "max_items: 100001", "has 100001 and had 100000"],
  ["a lowered limit", V1, "max_items: 100000", "max_items: 99999", "has 99999 and had 100000"],
  [
    "another order",
    V1,
    '  uint64 expected_head = 1;\n  // Each item is an encoded Entry.\n  repeated bytes entries = 2 [(sanguine.limits.field) = {min_bytes: 1, max_bytes: 8388608, max_count: 256, counts_from: "expected_head", encodes: "Entry"}];',
    '  repeated bytes entries = 2 [(sanguine.limits.field) = {min_bytes: 1, max_bytes: 8388608, max_count: 256, counts_from: "expected_head", encodes: "Entry"}];\n  uint64 expected_head = 1;',
    "has repeated and had uint64",
  ],
  [
    "a field more",
    V1,
    "message Author {",
    "message Author { bool more = 2;",
    "has bool and had string",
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

test.concurrent("a frozen protocol accepts comments and white space everywhere", SLOW, async () => {
  await inWorkspace(async (at) => {
    await at.freeze();

    for (const path of [V1, LIMITS]) {
      const tokens = tokensOf(await readFile(join(at.folder, path), "utf8"));

      const names = tokens
        .map((token) => token.text)
        .join(" ")
        .replaceAll(" . ", ".");

      const text = names.split(" ").join(` /* "a */\t// b's\n`);
      await at.write(path, `// license\n${text}/* end */`);
    }

    assert.deepEqual(await at.check(), { code: 0, said: NO_RELEASE, failed: "" });
  });
});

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
      await at.edit(V1, "max_items: 100000", "max_items: 99999");
      assert.equal((await at.check()).code, 0);

      await at.freeze();
      await at.edit(V1, "max_items: 99999", "max_items: 100000");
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
      await at.edit(V1, "max_items: 100000", "max_items: 100001");
      await at.edit(COPY, "max_items: 100000", "max_items: 100001");
    },
    /^proto\/frozen\/v1\/v1\/sanguine\.proto was released in refs\/tags\/v1\.0\.0: line \d+ has 100001 and had 100000\n/u,
  ],
  [
    "a protocol that is deleted with its frozen copy",
    async (at) => {
      await rm(join(at.folder, "proto/v1"), { recursive: true });
      await rm(join(at.folder, "proto/frozen"), { recursive: true });
    },
    /^proto\/frozen\/v1\/limits\.proto was released in refs\/tags\/v1\.0\.0: it is gone\nproto\/frozen\/v1\/v1\/sanguine\.proto was released/u,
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
    /^proto\/frozen\/v1\/limits\.proto was released in refs\/tags\/v1\.0\.0: it is gone\n/u,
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
        /limits\.proto was released in refs\/tags\/@sanguine\.build\/client@0\.1\.0: it is gone/u,
      );

      await at.freeze();
      assert.equal((await at.check()).failed, "");
    });
  },
);

test.concurrent("a tag on something without a protocol fails", SLOW, async () => {
  await inWorkspace(async (at) => {
    await rm(join(at.folder, "proto"), { recursive: true });
    await at.release("early");
    await cp(join(root, "proto/v1"), join(at.folder, "proto/v1"), { recursive: true });
    await cp(join(root, LIMITS), join(at.folder, LIMITS));
    assert.equal((await at.check()).failed, `refs/tags/early holds no protocol\n${HINT}`);
  });
});

test.concurrent("CI fails when it did not fetch a tag of origin", SLOW, async () => {
  await inWorkspace(async (origin) => {
    await origin.freeze();
    await origin.release("v1.0.0");

    await inWorkspace(async (at) => {
      const inCi = { GITHUB_ACTIONS: "true" };
      await at.git("remote", "add", "origin", origin.folder);
      await at.freeze();
      assert.deepEqual(await at.check(inCi), {
        code: 1,
        said: NO_RELEASE,
        failed: `refs/tags/v1.0.0 of origin is not in this checkout, so fetch the tags\n${HINT}`,
      });

      await at.git("fetch", "-q", "--depth=1", "origin", "+refs/tags/*:refs/tags/*");
      const said = "Compared the frozen protocols with 1 releases.\n";
      assert.deepEqual(await at.check(inCi), { code: 0, said, failed: "" });

      await rm(join(origin.folder, ".git"), { recursive: true });
      assert.notEqual((await at.check(inCi)).code, 0);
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

test.concurrent("a comment sign in a string is text, and a quote in a comment is not", () => {
  const texts = tokensOf('a = "// \\" /*"; // "\n\'*/\' /* \' */ b').map(({ text }) => text);
  assert.deepEqual(texts, ["a", "=", String.raw`"// \" /*"`, ";", "'*/'", "b"]);
});

for (const source of ['a "b', "a 'b\nc'", "a /* b", 'a "b\\']) {
  test.concurrent(`${JSON.stringify(source)} is not read to its end`, () => {
    assert.throws(() => tokensOf(source), /a string or a comment does not end/u);
  });
}

test.concurrent("comments can come before the syntax", () => {
  const source =
    '// license\n/* 1 */ syntax /* 2 */ = "proto3"; package a; message A { option (sanguine.limits.message) = {root: true, max_bytes: 1, max_depth: 1}; }';

  assert.equal(readSchema(source).package, "a");
  assert.throws(
    () => readSchema(source.replace("proto3", "proto2")),
    /must start with proto3 syntax/u,
  );
  assert.throws(
    () => readSchema(source.replace(/syntax.*?;/u, "")),
    /must start with proto3 syntax/u,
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
    await change("max_items: 100000", "max_items: 100001");
    await at.release("v1.0.1");
    await change("max_items: 100001", "max_items: 100000");

    assert.match(
      (await at.check()).failed,
      /^proto\/frozen\/v1\/v1\/sanguine\.proto was released in refs\/tags\/v1\.0\.1: line \d+ has 100000 and had 100001\nPut/u,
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
