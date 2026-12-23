import { readdirSync, readFileSync } from "node:fs";
import { basename, join } from "node:path";

import { describe, expect, test } from "vite-plus/test";

import { lint, type Report, type Source } from "../src/lint.ts";
import { loadBuilt } from "../src/load.ts";
import { coreOnly, everywhere } from "../src/rules/index.ts";

const { parser, std } = await loadBuilt();
const examples = join(import.meta.dirname, "../examples");
const rules = [...everywhere, ...coreOnly];

function check(text: Uint8Array | string, options: Partial<Source> = {}): Report {
  const bytes = new TextEncoder().encode(text.toString());

  return lint(parser, std, [
    { path: "example.blood", bytes, kind: "source", core: false, ...options },
  ]);
}

function run(rule: string, side: string): Array<{ name: string; report: Report }> {
  const folder = join(examples, rule, side);

  return readdirSync(folder)
    .toSorted()
    .map((name) => ({
      name,
      report: check(readFileSync(join(folder, name), "utf8"), {
        path: basename(name),
        kind: name.endsWith("package.blood") ? "manifest" : "source",
        core: rule === "core-pure",
      }),
    }));
}

test("every rule has a folder of examples and every folder has a rule", () => {
  expect(readdirSync(examples).toSorted()).toEqual(rules.map(({ id }) => id).toSorted());
});

describe.each(rules)("$id", ({ id, issue }) => {
  test("refuses each wrong example, and only for this reason", () => {
    const wrong = run(id, "wrong");

    expect(wrong.length).toBeGreaterThanOrEqual(2);

    for (const { name, report } of wrong) {
      expect(report.unreadable, name).toEqual([]);
      expect([...new Set(report.findings.map(({ rule }) => rule))], name).toEqual([id]);

      if (issue !== undefined) {
        expect(report.findings[0]?.message, name).toContain(
          `https://github.com/anomalyco/blood/issues/${issue}`,
        );
      }
    }
  });

  test("accepts each safe example", () => {
    for (const { name, report } of run(id, "safe")) {
      expect(report, name).toEqual({ findings: [], unreadable: [] });
    }
  });
});

test("names the line, the column and what to write instead", () => {
  const { findings } = check(
    readFileSync(join(examples, "lost-update/wrong/hidden-method.blood"), "utf8"),
  );

  expect(findings).toEqual([
    {
      path: "example.blood",
      line: 18,
      column: 5,
      rule: "lost-update",
      message:
        "The right side can change `c`, and this assignment then overwrites that change. Write `let step = ...` with the right side on its own line first, then `c.at += step`. See https://github.com/anomalyco/blood/issues/1215",
    },
  ]);
});

test("a file that the parser refuses is unreadable, never clean", () => {
  expect(check("namespace a\n\nfn broken( {\n")).toMatchObject({
    findings: [],
    unreadable: [{ path: "example.blood", line: 3 }],
  });
});

test("a file that is not UTF-8 is unreadable", () => {
  const report = lint(parser, std, [
    { path: "bad.blood", bytes: Uint8Array.of(0xff, 0xfe), kind: "source", core: false },
  ]);

  expect(report.unreadable).toEqual([
    { path: "bad.blood", line: 1, column: 1, reason: "the file is not UTF-8" },
  ]);
});

test("a method that no file declares counts as one that writes", () => {
  const { findings } = check("namespace a\nfn f(mut c: C) { c.at += c.mystery() }\n");

  expect(findings.map(({ rule }) => rule)).toEqual(["lost-update"]);
});

test("a very long function is still read", () => {
  const lines = Array.from({ length: 2000 }, (_, index) => `    let n${index} = ${index}`);

  const { findings, unreadable } = check(
    `namespace a\nfn f(mut c: C) {\n${lines.join("\n")}\n    c.at += c.mystery()\n}\n`,
  );

  expect(unreadable).toEqual([]);
  expect(findings).toHaveLength(1);
});
