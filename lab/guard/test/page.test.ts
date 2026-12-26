import { readFileSync } from "node:fs";
import { join } from "node:path";

import { expect, test } from "vite-plus/test";

import { readFolder } from "../break.ts";
import { checkNames, findBare, readContract } from "../list.ts";
import { anchor, findOdd, readSections, writePage } from "../page.ts";
import { seen } from "../seen.ts";

const root = join(import.meta.dirname, "../../..");
const read = (path: string): string => readFileSync(join(root, path), "utf8");
const contract = await readContract(root);

const readings = (await readFolder(join(import.meta.dirname, "../breaks"))).map((each) =>
  checkNames(each, contract),
);

const breaks = readings.flatMap((each) => (each.tag === "read" ? [each.planted] : []));
const page = read("docs/promises.md");

test("each break can be read, and each promise has one", () => {
  expect(readings.filter(({ tag }) => tag === "unreadable")).toEqual([]);
  expect(findBare(breaks)).toEqual([]);
});

test("docs/promises.md is what `pnpm guard --page` writes", () => {
  expect(page).toBe(writePage(breaks, read("docs/rules.md")));
});

test("a break that is there to be missed changes nothing on the page", () => {
  const rules = read("docs/rules.md");
  const [first] = breaks;

  const missed = first && {
    ...first,
    name: "to-be-missed",
    rules: ["J1"],
    expect: "survived" as const,
  };

  expect(writePage(missed ? [missed, ...breaks] : [], rules)).toBe(page);
  expect(findOdd(missed ? [missed, ...breaks] : [], readSections(rules))).toEqual([]);
});

test("every rule has a kept break or a line in seen.ts, and never an old one", () => {
  expect(findOdd(breaks, readSections(read("docs/rules.md")))).toEqual([]);
});

function hasTitle(text: string, title: string): boolean {
  const patterns = [...text.matchAll(/"((?:[^"\\\n]|\\.)*(?:%[sd]|\$\w+)(?:[^"\\\n]|\\.)*)"/gu)];

  return (
    text.includes(title) ||
    patterns.some(([, pattern = ""]) => {
      const parts = pattern.split(/%[sd]|\$\w+/u).map((part) => RegExp.escape(part));
      const [, ...words] = new RegExp(`^${parts.join("(.+)")}$`, "u").exec(title) ?? [];

      return (
        words.length > 0 && words.every((word) => /^\d+$/u.test(word) || text.includes(`"${word}"`))
      );
    })
  );
}

test("each test that seen.ts names is there", () => {
  const shared = read("packages/testing/src/suite.ts");

  expect(
    Object.values(seen).filter(({ test: name }) => {
      const [file, ...titles] = name?.split(" > ") ?? [];

      return (
        file !== undefined && !titles.every((title) => hasTitle(`${read(file)}${shared}`, title))
      );
    }),
    "Tests with another name now. Correct lab/guard/seen.ts and run `pnpm guard --page`",
  ).toEqual([]);
});

test("each link leads to a file, and to a heading of the rules", () => {
  const headings = readSections(read("docs/rules.md")).map(({ title }) => anchor(title));
  const targets = [...page.matchAll(/\]\((?!https:)([^)]+)\)/gu)].map(([, target = ""]) => target);

  expect(targets.length).toBeGreaterThan(headings.length);

  for (const target of new Set(targets.map((each) => each.split("#")[0] ?? ""))) {
    expect(() => read(join("docs", target)), target).not.toThrow();
  }

  const anchors = targets.flatMap((each) => each.split("#").slice(1));

  expect(anchors.filter((each) => !headings.includes(each))).toEqual([]);
});
