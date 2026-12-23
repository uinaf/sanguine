import { readdir, readFile } from "node:fs/promises";
import { basename, join, resolve } from "node:path";

import { minLength, object, optional, picklist, pipe, regex, safeParse, string } from "valibot";

import { verdicts } from "./verdict.ts";

const Head = object({
  Break: string(),
  Promise: string(),
  Rule: string(),
  Test: pipe(
    string(),
    regex(
      /^\S+\.test\.ts > \S/u,
      'its test must look like "path/to/file.test.ts > name of the test"',
    ),
  ),
  Message: pipe(
    string(),
    minLength(10, "its message is too short, so another failure can contain it by chance"),
  ),
  Expect: optional(picklist(verdicts, `Expect must be one of: ${verdicts.join(", ")}`)),
});

export type Break = {
  name: string;
  file: string;
  what: string;
  promise: string;
  rules: Array<string>;
  test: string;
  message: string;
  expect: (typeof verdicts)[number] | undefined;
};

export type Reading =
  | { tag: "read"; planted: Break }
  | { tag: "unreadable"; name: string; why: string };

export function parseBreak(file: string, text: string): Reading {
  const name = basename(file, ".patch");
  const [head = ""] = text.split(/^(?:diff --git |--- )/mu);
  const lines = head.split("\n").filter((each) => each !== "");
  const pairs = lines.map((each) => /^(?<key>[A-Z][a-z]+): (?<value>.*\S)$/u.exec(each)?.groups);
  const found = new Map(pairs.map((pair) => [pair?.["key"] ?? "", pair?.["value"] ?? ""]));
  const wanted = Object.keys(Head.entries).filter((key) => key !== "Expect");
  const unknown = [...found.keys()].filter((key) => !(key in Head.entries));
  const missing = wanted.filter((key) => !found.has(key));

  if (unknown.length + missing.length > 0 || found.size !== lines.length) {
    return {
      tag: "unreadable",
      name,
      why: `the lines above the patch must be ${wanted.join(", ")}, each once and each on one line`,
    };
  }

  const result = safeParse(Head, Object.fromEntries(found));

  if (!result.success) {
    return { tag: "unreadable", name, why: result.issues[0].message };
  }

  const {
    Break: what,
    Promise: promise,
    Rule,
    Test: test,
    Message: message,
    Expect,
  } = result.output;

  return {
    tag: "read",
    planted: {
      name,
      file: resolve(file),
      what,
      promise,
      rules: Rule.split(", "),
      test,
      message,
      expect: Expect,
    },
  };
}

export async function readBreak(file: string): Promise<Reading> {
  return parseBreak(file, await readFile(file, "utf8"));
}

export async function readFolder(folder: string): Promise<Array<Reading>> {
  const files = (await readdir(folder)).filter((file) => file.endsWith(".patch")).toSorted();

  return Promise.all(files.map((file) => readBreak(join(folder, file))));
}
