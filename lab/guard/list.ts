import { existsSync } from "node:fs";
import { readFile } from "node:fs/promises";
import { join } from "node:path";

import type { Break, Reading } from "./break.ts";
import { promises } from "./promises.ts";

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

  const { name, promise, rules } = reading.planted;
  const unknown = rules.find((rule) => !isKnown(contract, rule));

  if (!promises.some(({ id }) => id === promise)) {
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

function describeBreak({ name, what, rules, test, message, expect }: Break): string {
  if (expect !== undefined) {
    return `  control    ${what} (${name}): ${expect}`;
  }

  return [
    `  break      ${what} (${name})`,
    `             ${rules.join(", ")} · ${test}`,
    `             must say: ${message}`,
  ].join("\n");
}

export function describePromises(breaks: Array<Break>, contract: Contract): string {
  const written = new Set(breaks.map(({ name }) => name));

  const rows = promises.map(({ id, promise, planned }) => {
    const mine = breaks.filter((each) => each.promise === id);
    const missing = planned.filter(({ name }) => !written.has(name));

    return [
      `${promise} (${id})`,
      ...mine.map(describeBreak),
      ...missing.map(({ what, rule, issue }) => `  NOT BUILT  ${what} · ${rule} · #${issue}`),
      ...(mine.length + missing.length === 0
        ? ["  NOT BUILT  nobody has written a break yet"]
        : []),
    ];
  });

  const named = new Set(breaks.flatMap(({ rules }) => rules));
  const open = [...contract.rules].filter((rule) => !named.has(rule));

  return [
    ...rows.map((lines) => lines.join("\n")),
    `Rules without a break: ${open.length} of ${contract.rules.size}. ${open.join(", ")}`,
  ].join("\n\n");
}

export function countNotBuilt(breaks: Array<Break>): number {
  const written = new Set(breaks.map(({ name }) => name));

  return promises.filter(
    ({ id, planned }) =>
      planned.some(({ name }) => !written.has(name)) ||
      !breaks.some(({ promise }) => promise === id),
  ).length;
}
