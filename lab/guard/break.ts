import { readdir, readFile } from "node:fs/promises";
import { basename, dirname, join, resolve } from "node:path";

import { object, optional, picklist, pipe, regex, safeParse, string } from "valibot";

import type { Check } from "./check.ts";
import { onePath } from "./one-path.ts";
import { findVague, type Values } from "./values.ts";
import { verdicts } from "./verdict.ts";

const Head = object({
  Break: string(),
  Promise: string(),
  Rule: string(),
  Test: optional(
    pipe(
      string(),
      regex(
        /^\S+\.test\.ts > \S/u,
        'its test must look like "path/to/file.test.ts > name of the test"',
      ),
    ),
  ),
  Script: optional(
    pipe(
      string(),
      regex(/^\S+\.ts(?: \S+)*$/u, 'its script must look like "path/to/file.ts --option"'),
    ),
  ),
  Expected: string(),
  Got: string(),
  Expect: optional(picklist(verdicts, `Expect must be one of: ${verdicts.join(", ")}`)),
});

const always = ["Break", "Promise", "Rule", "Expected", "Got"];

export type Break = {
  name: string;
  file: string;
  what: string;
  promise: string;
  rules: Array<string>;
  check: Check;
  values: Values;
  expect: (typeof verdicts)[number] | undefined;
};

export type Reading =
  | { tag: "read"; planted: Break }
  | { tag: "unreadable"; name: string; why: string };

function isControl(file: string): boolean {
  return basename(dirname(resolve(file))) === "controls";
}

function readCheck(
  promise: string,
  { Test, Script }: { Test?: string | undefined; Script?: string | undefined },
): Check | undefined {
  if (Test !== undefined && Script === undefined) {
    const [file = "", ...titles] = Test.split(" > ");

    return { tag: "test", file: onePath(file), name: titles.join(" > ") };
  }

  if (Script !== undefined && Test === undefined) {
    const [file = "", ...args] = Script.split(" ");

    return { tag: "script", file: onePath(file), args, promise };
  }

  return undefined;
}

export function parseBreak(file: string, text: string): Reading {
  const name = basename(file, ".patch");
  const unreadable = (why: string): Reading => ({ tag: "unreadable", name, why });
  const [head = ""] = text.split(/^(?:diff --git |--- )/mu);
  const lines = head.split("\n").filter((each) => each !== "");
  const pairs = lines.map((each) => /^(?<key>[A-Z][a-z]+): (?<value>.*\S)$/u.exec(each)?.groups);
  const found = new Map(pairs.map((pair) => [pair?.["key"] ?? "", pair?.["value"] ?? ""]));
  const unknown = [...found.keys()].filter((key) => !(key in Head.entries));
  const missing = always.filter((key) => !found.has(key));

  if (unknown.length + missing.length > 0 || found.size !== lines.length) {
    return unreadable(
      `the lines above the patch must be ${always.join(", ")} and Test or Script, each once and each on one line`,
    );
  }

  const result = safeParse(Head, Object.fromEntries(found));

  if (!result.success) {
    return unreadable(result.issues[0].message);
  }

  const {
    Break: what,
    Promise: promise,
    Rule,
    Expected: expected,
    Got: got,
    Expect,
  } = result.output;

  const check = readCheck(promise, result.output);
  const vague = findVague({ expected, got });

  if (check === undefined) {
    return unreadable("it needs one line Test or one line Script");
  }

  if (check.file.startsWith("../")) {
    return unreadable(`its check must be a file of this repository, and ${check.file} is not`);
  }

  if (vague !== undefined) {
    return unreadable(vague);
  }

  if (isControl(file) !== (Expect !== undefined)) {
    return unreadable("a control needs the line Expect, and nothing else may have it");
  }

  return {
    tag: "read",
    planted: {
      name,
      file: resolve(file),
      what,
      promise,
      rules: Rule.split(", "),
      check,
      values: { expected, got },
      expect: Expect,
    },
  };
}

export async function readBreak(file: string): Promise<Reading> {
  return file.endsWith(".patch")
    ? parseBreak(file, await readFile(file, "utf8"))
    : { tag: "unreadable", name: basename(file), why: "the name of a break must end with .patch" };
}

export async function readFolder(folder: string): Promise<Array<Reading>> {
  const files = (await readdir(folder)).toSorted();

  return Promise.all(files.map((file) => readBreak(join(folder, file))));
}
