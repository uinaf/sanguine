import { expect, test } from "vite-plus/test";

import "../../core/test/whole.ts";
import {
  digestRequest,
  nameRevision,
  readRevision,
  type Revision,
  writeRevision,
} from "../src/revision.ts";
import { checkTree } from "../src/tree.ts";

const entryFromPython = String.raw`{"format":1,"saveId":"save 1","request":"086cd172e194511109ce444112fb1db9a4dcffa984806a12eab95cec7d78dd98","base":"6-7e6cdbc4c5534a27574aca4fc8970435debb0354dac651401163448fb1d98feb","author":"ann","savedAt":1766620800000,"runtime":"html","start":"index.html","files":[{"path":"index.html","name":"00000000000000000000000000000001","digest":"e2c6c0ea7c7900c31f953e48d30d5e839801ab90630d751e7c8426ed5859da47","size":14},{"path":"söz/ışık \"1\".css","name":"00000000000000000000000000000002","digest":"b534a6d4e7245b987a5baca0421438279d5ff449fa902ff1f4ed7ca57157e8a3","size":17}]}`;

const nameFromPython = "7-d730fc2ffc82ec34cf414125a62e62d12f9b0239218d47ea518623e60b3d4067";

const page = {
  path: "index.html",
  name: `${"0".repeat(31)}1`,
  digest: "e2c6c0ea7c7900c31f953e48d30d5e839801ab90630d751e7c8426ed5859da47",
  size: 14,
};

const style = {
  path: 'söz/ışık "1".css',
  name: `${"0".repeat(31)}2`,
  digest: "b534a6d4e7245b987a5baca0421438279d5ff449fa902ff1f4ed7ca57157e8a3",
  size: 17,
};

const revision: Revision = {
  saveId: "save 1",
  request: "086cd172e194511109ce444112fb1db9a4dcffa984806a12eab95cec7d78dd98",
  base: "6-7e6cdbc4c5534a27574aca4fc8970435debb0354dac651401163448fb1d98feb",
  author: "ann",
  savedAt: 1_766_620_800_000,
  runtime: "html",
  start: "index.html",
  files: [page, style],
};

const request = { ...revision, artifact: "artifact" };
const bytes = (text: string): Uint8Array => new TextEncoder().encode(text);

function written(each: Revision): Uint8Array {
  const answer = writeRevision(each);

  if (answer.tag !== "entry") {
    throw new Error(`the entry has ${answer.size} bytes`);
  }

  return answer.entry;
}

function whyRefused(entry: Uint8Array): string {
  try {
    return `it was read: ${readRevision(entry).saveId}`;
  } catch (error) {
    return String(error);
  }
}

const whatItWrites = (each: Revision): string => {
  try {
    return writeRevision(each).tag;
  } catch (error) {
    return error instanceof Error ? error.message : "no error";
  }
};

test("an entry of format 1 keeps its bytes", () => {
  expect(new TextDecoder().decode(written(revision))).toBe(entryFromPython);
  expect(readRevision(bytes(entryFromPython))).toEqual(revision);
});

test("the first revision has no base", () => {
  const first = { ...revision, base: null };

  expect(readRevision(written(first))).toEqual(first);
});

test("the name of a revision is its position and the digest of its entry", async () => {
  expect(await nameRevision(7, bytes(entryFromPython))).toBe(nameFromPython);
});

test("after a restore, another entry at the same position has another name", async () => {
  const last = { ...style, name: `${"0".repeat(31)}3` };
  const later = { ...revision, savedAt: revision.savedAt + 1 };
  const names: Array<string> = [];

  for (const each of [revision, later, { ...revision, files: [page, last] }]) {
    names.push(await nameRevision(7, written(each)));
  }

  expect(names.filter((name, index) => names.indexOf(name) !== index)).toEqual([]);
});

test("a request is the digest of all that the caller chose", async () => {
  const digest = await digestRequest(request);
  const same: Array<string> = [];

  const others = {
    artifact: { ...request, artifact: "another" },
    base: { ...request, base: nameFromPython },
    "no base": { ...request, base: null },
    runtime: { ...request, runtime: "react" },
    start: { ...request, start: style.path },
    path: { ...request, files: [page, { ...style, path: "b.css" }] },
    digest: { ...request, files: [page, { ...style, digest: page.digest }] },
    size: { ...request, files: [page, { ...style, size: 18 }] },
    "fewer files": { ...request, files: [page] },
  };

  for (const [name, other] of Object.entries(others)) {
    if ((await digestRequest(other)) === digest) {
      same.push(name);
    }
  }

  expect(same).toEqual([]);
  expect(digest).toBe(revision.request);
});

test("a save that is sent again is the same request, in any order of its files", async () => {
  const again = { ...request, files: [{ ...style, name: page.name }, page] };

  expect(await digestRequest(again)).toBe(revision.request);
});

test.for([
  [
    "a newer format",
    entryFromPython.replace('"format":1', '"format":2'),
    "the entry has format 2, and",
  ],
  ["a field that it does not know", entryFromPython.replace("{", '{"theme":"dark",'), "theme"],
  ["a missing field", entryFromPython.replace('"author":"ann",', ""), "author"],
  ["a path that climbs out", entryFromPython.replace("söz/", "../"), "not a path"],
  [
    "a start that is not a file",
    entryFromPython.replace('"start":"index', '"start":"other'),
    "start is",
  ],
  ["one path twice", entryFromPython.replace(/söz[^,]*css/u, "index.html"), "a path twice"],
  ["the name of another place", entryFromPython.replace('"name":"0', '"name":"/'), "stored file"],
  ["a digest in capital letters", entryFromPython.replace("e2c6", "E2C6"), "not a digest"],
  ["a size below 0", entryFromPython.replace('"size":14', '"size":-1'), ">=0"],
  ["half of a byte", entryFromPython.replace('"size":14', '"size":1.5'), "safe integer"],
  [
    "a file with a field that it does not know",
    entryFromPython.replace('{"path"', '{"mode":7,"path"'),
    "mode",
  ],
  ["a short digest", entryFromPython.replace("e2c6c0ea", ""), "not a digest"],
  ["a long digest", entryFromPython.replace("e2c6", "e2c6e2c6"), "not a digest"],
  ["a short name", entryFromPython.replace('"name":"0000', '"name":"'), "stored file"],
  ["a long name", entryFromPython.replace('"name":"0', '"name":"00'), "stored file"],
  ["no save id", entryFromPython.replace('"save 1"', '""'), "!0"],
  ["no runtime", entryFromPython.replace('"html"', '""'), "!0"],
  ["a time before all others", entryFromPython.replace("1766620800000", "-1"), ">=0"],
  ["no author", entryFromPython.replace('"ann"', '""'), "!0"],
  ["a base before the first", entryFromPython.replace('"6-', '"0-'), "not a revision"],
  ["half of a file", entryFromPython.slice(0, 300), "JSON"],
  ["a mark at the start", `\ufeff${entryFromPython}`, "JSON"],
])("an entry with %s is refused", ([, entry = "", message]) => {
  expect(entry).not.toBe(entryFromPython);
  expect(whyRefused(bytes(entry))).toContain(message);
});

test("an entry with damaged text is refused", () => {
  const damaged = bytes(entryFromPython);

  damaged[entryFromPython.indexOf("söz") + 1] = 0xff;
  expect(whyRefused(damaged)).toContain("not valid");
});

test("a stored entry can be read when a new tree like it is refused", () => {
  const mebibyte = 1024 * 1024;

  const many = (count: number, size: number) =>
    Array.from({ length: count }, (_, index) => ({ ...page, path: `${index}`, size }));

  const trees = {
    bad_path: [{ ...page, path: "a".repeat(201) }],
    too_many_files: many(501, 1),
    file_too_large: many(1, 10 * mebibyte + 1),
    revision_too_large: many(6, 10 * mebibyte),
    same_path: [page, { ...page, path: "INDEX.html" }],
    file_is_folder: [page, { ...page, path: "index.html/a" }],
  };

  for (const [refusal, files] of Object.entries(trees)) {
    const old = { ...revision, start: files[0]?.path ?? "", files };

    expect(checkTree(old)?.tag).toBe(refusal);
    expect(readRevision(written(old))).toEqual(old);
  }

  const twice = [page, { ...page, path: "caf\u00e9" }, { ...page, path: "cafe\u0301" }];

  expect(readRevision(written({ ...revision, files: twice })).files).toEqual(twice);

  const long = { ...revision, runtime: "r".repeat(600_000) };

  expect(writeRevision(long).tag).toBe("too_large");
  expect(readRevision(bytes(entryFromPython.replace("html", long.runtime)))).toEqual(long);
});

test("nothing is written that cannot be read", () => {
  expect(whatItWrites(revision)).toBe("entry");
  expect(whatItWrites({ ...revision, request: "short" })).toBe("not a digest");
  expect(whatItWrites({ ...revision, base: "6-7e6c" })).toBe("not a revision");
  expect(whatItWrites({ ...revision, start: "other" })).toBe("start is not a file");
  expect(whatItWrites({ ...revision, files: [page, page] })).toBe("a path twice");
  expect(whatItWrites({ ...revision, savedAt: Number.NaN })).toContain("number");
});

test("every tree that is accepted can be written and read", () => {
  const letters = ["a", "A", "/", ".", '"'];
  const two = letters.flatMap((one) => letters.map((other) => one + other));
  const paths = [...letters, ...two, ...two.flatMap((one) => letters.map((other) => one + other))];
  const wrong: Array<string> = [];
  let accepted = 0;

  for (const one of paths) {
    for (const other of paths) {
      const files = [
        { ...page, path: one },
        { ...style, path: other },
      ];

      if (checkTree({ start: one, files }) === undefined) {
        const each = { ...revision, start: one, files };

        accepted += 1;

        if (JSON.stringify(readRevision(written(each))) !== JSON.stringify(each)) {
          wrong.push(`${one} ${other}`);
        }
      }
    }
  }

  expect(wrong).toEqual([]);
  expect(accepted).toBeGreaterThan(1000);
});

test("the largest tree fits in an entry, and a larger entry is refused", () => {
  const files = Array.from({ length: 500 }, (_, index) => ({
    ...page,
    path: `${index}`.padStart(200, '"'),
    size: 104_857,
  }));

  const largest = { ...revision, start: files[0]?.path ?? "", files };
  const { length } = written(largest);

  expect(checkTree(largest)).toBeUndefined();
  expect(length).toBeLessThan(300_000);

  const rest = 512 * 1024 - length + revision.runtime.length;

  expect(written({ ...largest, runtime: "r".repeat(rest) }).length).toBe(512 * 1024);
  expect(writeRevision({ ...largest, runtime: "r".repeat(rest + 1) })).toEqual({
    ...{ tag: "too_large", size: 512 * 1024 + 1, most: 512 * 1024 },
  });
});
