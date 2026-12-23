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
        expect(report.findings[0]?.message, name).toMatch(
          /See https:\/\/github\.com\/anomalyco\/blood\/issues\/\d+$/u,
        );
      }
    }

    if (issue !== undefined) {
      expect(JSON.stringify(wrong)).toContain(`anomalyco/blood/issues/${issue}`);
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
        "This assignment can also change `c` on the way, and then one of the two changes is lost. Write `let step = ...` with the right side on its own line first, then assign `step`. See https://github.com/anomalyco/blood/issues/1215",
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

test("the message for a picked copy names the original in each branch", () => {
  const { findings } = check(readFileSync(join(examples, "element-copy/wrong/if.blood"), "utf8"));

  expect(findings.map(({ message }) => message)).toEqual([
    "`c` can be a silent copy of `a` or `b`, so `c.read()` can change only the copy. Write the change once in each branch, with the original name there: `a`, `b`. If you want a copy, write `.clone()`. If you want to take the value, write `move`. See https://github.com/anomalyco/blood/issues/2791",
  ]);
});

test("the message for a copy of a copy names the first original", () => {
  const { findings } = check(
    readFileSync(join(examples, "element-copy/wrong/moved-copy.blood"), "utf8"),
  );

  expect(findings.map(({ message }) => message)).toEqual([
    "`c` can be a silent copy of `all[0]`, so `c.at = 2` can change only the copy. Change `all[0]` by its own name. If you want a copy, write `.clone()`. If you want to take the value, write `move`. See https://github.com/anomalyco/blood/issues/649",
  ]);
});

test.each([
  ["let p = all[0]\n    let c = p.items\n    c.push(1)", "`all[0].items`", "`all[0].items`"],
  [
    "let p = all[0]\n    let all: Vec<Bag> = []\n    let c = p\n    c.at = 1",
    "`all[0]`",
    "the original",
  ],
  ["let c = all[0]\n    let all: Vec<Bag> = []\n    c.at = 1", "`all[0]`", "the original"],
])("names the right original for %j", (body, source, advice) => {
  const { findings } = check(
    `namespace a\nstruct Bag { items: Vec<u64>, at: u64 }\nfn f(mut all: Vec<Bag>) {\n    ${body}\n}\n`,
  );

  expect(findings).toHaveLength(1);
  expect(findings[0]?.message).toContain(`\`c\` can be a silent copy of ${source}, so`);
  expect(findings[0]?.message).toContain(`Change ${advice} by its own name.`);
});

test("does not repeat a hidden name in the advice for several branches", () => {
  const { findings } = check(
    "namespace a\nstruct Bag { at: u64 }\nfn f(mut all: Vec<Bag>, mut other: Vec<Bag>) {\n    let p = all[0]\n    let all: Vec<Bag> = []\n    let c = if true { p } else { other[0] }\n    c.at = 1\n}\n",
  );

  expect(findings).toHaveLength(1);
  expect(findings[0]?.message).toContain("with the original name there. If you want a copy");
});

const shiftText = "fn f(mut v: Vec<Spot>) { v.insert(0, Spot {}) }";

test("a name means the declaration in its own namespace", () => {
  const { findings } = check(
    `namespace a\nstruct Spot {}\n${shiftText}\nnamespace b\n@derive(Copy)\nstruct Spot {}\n${shiftText}\n`,
  );

  expect(findings.map(({ line, rule }) => ({ line, rule }))).toEqual([
    { line: 7, rule: "copy-shift" },
  ]);
});

test("a name with two declarations is unknown, and the message says where they are", () => {
  const { findings } = check(
    `namespace a\nstruct Spot {}\n@derive(Copy)\nstruct Spot {}\n${shiftText}\n`,
  );

  expect(findings.map(({ rule }) => rule)).toEqual(["copy-shift"]);
  expect(findings[0]?.message).toContain(
    "`a.Spot` is declared at example.blood:2 and example.blood:3.",
  );
});
