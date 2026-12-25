import { existsSync } from "node:fs";
import { readFile } from "node:fs/promises";
import { join } from "node:path";

import type { Break, Reading } from "./break.ts";
import { promises, theSample } from "./promises.ts";

export type Contract = { rules: Set<string>; sections: Set<string>; spec: Set<string> };

function headings(text: string): Set<string> {
  return new Set([...text.matchAll(/^## (\d+)\. /gmu)].map(([, number = ""]) => number));
}

export async function readContract(root: string): Promise<Contract> {
  const rules = await readFile(join(root, "docs/rules.md"), "utf8");
  const spec = join(root, "model/SPEC.md");

  return {
    rules: new Set([...rules.matchAll(/^- (?:\*\*)?([A-Z]\d+)\./gmu)].map(([, id = ""]) => id)),
    sections: headings(rules),
    spec: existsSync(spec) ? headings(await readFile(spec, "utf8")) : new Set(),
  };
}

function isKnown({ rules, sections, spec }: Contract, rule: string): boolean {
  const [where = "", number = ""] = rule.split(" ");

  return (
    rules.has(rule) ||
    (where === "rules" && sections.has(number)) ||
    (where === "SPEC" && spec.has(number)) ||
    /^#[1-9]\d*$/u.test(rule)
  );
}

export function checkNames(reading: Reading, contract: Contract): Reading {
  if (reading.tag === "unreadable") {
    return reading;
  }

  const { name, promise, rules, expect } = reading.planted;
  const unknown = rules.find((rule) => !isKnown(contract, rule));

  if (expect === undefined ? !promises.some(({ id }) => id === promise) : promise !== theSample) {
    return { tag: "unreadable", name, why: `promises.ts has no promise "${promise}"` };
  }

  return unknown === undefined
    ? reading
    : {
        tag: "unreadable",
        name,
        why: `there is no rule "${unknown}". Use E3, rules 1, SPEC 4 or #20`,
      };
}

export function findBare(breaks: Array<Break>): Array<Reading> {
  return promises
    .filter(({ id }) => !breaks.some(({ promise }) => promise === id))
    .map(({ id }) => ({ tag: "unreadable", name: id, why: "no break proves this promise" }));
}

function describeBreak({ name, what, rules, check }: Break): string {
  return [
    `  break      ${what} (${name})`,
    `             ${rules.join(", ")} · ${check.file} ${check.tag === "test" ? `> ${check.name}` : check.args.join(" ")}`,
  ].join("\n");
}

export function describePromises(breaks: Array<Break>, contract: Contract): string {
  const rows = promises.map(({ id, promise }) => [
    `${promise} (${id})`,
    ...breaks.flatMap((each) => (each.promise === id ? [describeBreak(each)] : [])),
  ]);

  const named = new Set(breaks.flatMap(({ rules, expect }) => (expect === undefined ? rules : [])));
  const open = [...contract.rules].filter((rule) => !named.has(rule));

  return [
    ...rows.map((lines) => lines.join("\n")),
    `Rules without a break: ${open.length} of ${contract.rules.size}. ${open.join(", ")}`,
  ].join("\n\n");
}
