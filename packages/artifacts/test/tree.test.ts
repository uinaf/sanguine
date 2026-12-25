import { expect, test } from "vite-plus/test";

import "../../core/test/whole.ts";
import { limits } from "../src/budget.ts";
import { checkTree, type Refusal } from "../src/tree.ts";

const mebibyte = 1024 * 1024;

const paths = (count: number): Array<string> =>
  Array.from({ length: count }, (_, index) => `${index}`);

const treeOf = (all: ReadonlyArray<string>, size = 1) => ({
  start: all[0] ?? "",
  files: all.map((path) => ({ path, size })),
});

const check = (...all: ReadonlyArray<string>): Refusal["tag"] | "accepted" =>
  checkTree(treeOf(all))?.tag ?? "accepted";

test.for([
  ["an empty path", ""],
  ["a slash at the start", "/a"],
  ["a slash at the end", "a/"],
  ["an empty part", "a//b"],
  ["the same folder", "./a"],
  ["the same folder in the middle", "a/./b"],
  ["the folder above", "../a"],
  ["the folder above in the middle", "a/../b"],
  ["the folder above at the end", "a/.."],
  ["a backslash", String.raw`a\b`],
  ["a line break", "a\nb"],
  ["a zero", "a\0"],
  ["a control character above ASCII", "a\u0085"],
  ["half of a character", "a\ud800"],
])("%s is no path", ([, path = ""]) => {
  expect(checkTree(treeOf([path]))).toEqual({ tag: "bad_path", path });
});

test.for([
  ["dots inside a name", "..a/b../...c/.d"],
  ["a space", " a / b "],
  ["what a URL escapes", "a%2f..%2fb?c#d"],
  ["other scripts", "söz/ışık/図/🙂.svg"],
  ["a word that JavaScript knows", "__proto__/constructor"],
])("%s can be in a path", ([, path = ""]) => {
  expect(check(path)).toBe("accepted");
});

test("a path has at most 200 bytes, not 200 characters", () => {
  expect(check("a".repeat(200))).toBe("accepted");
  expect(check("a".repeat(201))).toBe("bad_path");
  expect(check("é".repeat(100))).toBe("accepted");
  expect(check("é".repeat(101))).toBe("bad_path");
});

test.for([
  ["the same path", "a", "a"],
  ["another case", "Read/Me.md", "read/mE.md"],
  ["one letter written as two", "caf\u00e9", "cafe\u0301"],
  ["both", "CAF\u00c9", "cafe\u0301"],
  ["a sharp s", "straße", "STRASSE"],
  ["a large sharp s", "STRA\u1e9eE", "strasse"],
  ["a sigma at the end of a word", "ΟΔΟΣ", "οδος"],
  ["a long s", "ſ", "S"],
  ["the sign for kelvin", "\u212a", "k"],
  ["two marks in another order", "α\u0345\u0301", "α\u0301\u0345"],
])("two files cannot have %s", ([, one = "", other = ""]) => {
  expect(checkTree(treeOf([one, other]))).toEqual({ tag: "same_path", paths: [one, other] });
});

test("i with and without a dot are two letters", () => {
  expect(check("kız", "kiz", "k\u0130z")).toBe("accepted");
  expect(check("kız", "KIZ")).toBe("accepted");
  expect(check("kiz", "KIZ")).toBe("same_path");
});

test("two letters are the same path exactly when Unicode folds them together", () => {
  const wrong: Array<string> = [];
  let pairs = 0;

  for (let code = 0x80; code <= 0x10_ff_ff; code += 1) {
    const letter = code >= 0xd8_00 && code <= 0xdf_ff ? "" : String.fromCodePoint(code);
    const others = new Set([letter.toUpperCase(), letter.toLowerCase()]);

    for (const other of others) {
      if (other !== letter && other === String.fromCodePoint(other.codePointAt(0) ?? 0)) {
        const isSame = new RegExp(`^${letter}$`, "iu").test(other);

        pairs += 1;

        if (check(letter, other) !== (isSame ? "same_path" : "accepted")) {
          wrong.push(`${letter} ${other}`);
        }
      }
    }
  }

  expect(wrong).toEqual([]);
  expect(pairs).toBeGreaterThan(2000);
});

test("a file is not a folder at the same time", () => {
  const refusal = { tag: "file_is_folder", file: "a", inside: "A/b/c" };

  expect(checkTree(treeOf(["a", "A/b/c"]))).toEqual(refusal);
  expect(checkTree(treeOf(["A/b/c", "a"]))).toEqual(refusal);
  expect(checkTree(treeOf(["x/a/b", "x/a"]))).toEqual({
    tag: "file_is_folder",
    file: "x/a",
    inside: "x/a/b",
  });
  expect(checkTree(treeOf(["X/ß", "x/SS/b"]))).toEqual({
    tag: "file_is_folder",
    file: "X/ß",
    inside: "x/SS/b",
  });
  expect(check("a", "ab/c", "b/a", "a.b/c")).toBe("accepted");
});

test("the start is exactly one of the paths", () => {
  const { files } = treeOf(["index.html", "a/b"]);

  for (const start of ["Index.html", "index.html/", "a", ""]) {
    expect(checkTree({ start, files })).toEqual({ tag: "no_start", start });
  }

  expect(checkTree({ start: "a/b", files })).toBeUndefined();
  expect(checkTree({ start: "", files: [] })).toEqual({ tag: "no_start", start: "" });
});

test.for([-1, 0.5, Number.NaN, Number.NEGATIVE_INFINITY, Number.POSITIVE_INFINITY, 2 ** 53])(
  "a file cannot have %d bytes",
  (size) => {
    const full = treeOf(paths(6), 10 * mebibyte);

    expect(checkTree(treeOf(["a"], size))).toEqual({ tag: "bad_size", path: "a", size });
    expect(checkTree({ ...full, files: [...full.files, { path: "b", size }] })).toEqual({
      ...{ tag: "bad_size", path: "b", size },
    });
  },
);

test("a tree at a limit is accepted, and one above it is not", () => {
  expect(checkTree(treeOf(paths(500)))).toBeUndefined();
  expect(checkTree(treeOf(paths(501)))).toEqual({ tag: "too_many_files", files: 501, most: 500 });

  expect(checkTree(treeOf(["a"], 0))).toBeUndefined();
  expect(checkTree(treeOf(["a"], 10 * mebibyte))).toBeUndefined();
  expect(checkTree(treeOf(["a"], 10 * mebibyte + 1))).toEqual({
    ...{ tag: "file_too_large", path: "a" },
    ...{ size: 10 * mebibyte + 1, most: 10 * mebibyte },
  });

  const full = treeOf(paths(5), 10 * mebibyte);

  expect(checkTree(full)).toBeUndefined();
  expect(checkTree({ ...full, files: [...full.files, { path: "more", size: 1 }] })).toEqual({
    ...{ tag: "revision_too_large" },
    ...{ size: 50 * mebibyte + 1, most: 50 * mebibyte },
  });
  expect(limits.revisionBytes).toBe(50 * mebibyte);
});
