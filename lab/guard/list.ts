import { existsSync } from "node:fs";
import { readFile } from "node:fs/promises";
import { join } from "node:path";

import type { Break, Reading } from "./break.ts";
import { promises, type Promised, theSample } from "./promises.ts";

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

export function findListProblems(
  readings: Array<Reading>,
  listed: Array<Pick<Promised, "id" | "breaks">>,
): Array<Reading> {
  const wanted = listed.flatMap(({ id, breaks }) => breaks.map((name) => ({ id, name })));

  const found = readings.map((each) =>
    each.tag === "read"
      ? { name: each.planted.name, promise: each.planted.promise }
      : { name: each.name, promise: undefined },
  );

  return [
    ...wanted.flatMap(({ id, name }) => {
      const mine = found.find((each) => each.name === name);

      if (mine === undefined) {
        return [{ name, why: `promises.ts names it under "${id}", but its file is missing` }];
      }

      return mine.promise === undefined || mine.promise === id
        ? []
        : [
            {
              name,
              why: `promises.ts names it under "${id}", but its Promise is "${mine.promise}"`,
            },
          ];
    }),
    ...found.flatMap(({ name }) =>
      wanted.some((each) => each.name === name)
        ? []
        : [{ name, why: "promises.ts does not name it. Add it to the breaks of its promise" }],
    ),
  ].map((each) => ({ tag: "unreadable", ...each }));
}

export function findTwins(readings: Array<Reading>): Array<Reading> {
  const seen = new Map<string, string>();

  return readings.flatMap((each): Array<Reading> => {
    if (each.tag === "unreadable") {
      return [];
    }

    const { name, check, values } = each.planted;
    const key = JSON.stringify([check, values]);
    const twin = seen.get(key);

    seen.set(key, twin ?? name);

    return twin === undefined
      ? []
      : [
          {
            tag: "unreadable",
            name,
            why: `it fails exactly like ${twin}, so nobody can tell them apart. Compare a value that names each mistake`,
          },
        ];
  });
}

export function takePart<Item>(items: Array<Item>, part: number, parts: number): Array<Item> {
  return items.filter((_, index) => index % parts === part);
}

function describeBreak({ name, what, rules, check, values }: Break): string {
  return [
    `  break      ${what} (${name})`,
    `             ${rules.join(", ")} · ${check.file} ${check.tag === "test" ? `> ${check.name}` : check.args.join(" ")}`,
    `             ${values.expected} becomes ${values.got}`,
  ].join("\n");
}

export function describePromises(breaks: Array<Break>, contract: Contract): string {
  const rows = promises.map(({ id, promise, planned }) => {
    const mine = breaks.filter((each) => each.promise === id && each.expect === undefined);

    return [
      `${promise} (${id})`,
      ...mine.map(describeBreak),
      ...planned.map(({ what, rule, issue }) => `  NOT BUILT  ${what} · ${rule} · #${issue}`),
      ...(mine.length + planned.length === 0
        ? ["  NOT BUILT  nobody has written a break yet"]
        : []),
    ];
  });

  const named = new Set(breaks.flatMap(({ rules, expect }) => (expect === undefined ? rules : [])));
  const open = [...contract.rules].filter((rule) => !named.has(rule));

  return [
    ...rows.map((lines) => lines.join("\n")),
    `Rules without a break: ${open.length} of ${contract.rules.size}. ${open.join(", ")}`,
  ].join("\n\n");
}

export function countNotBuilt(): number {
  return promises.filter(({ breaks, planned }) => breaks.length === 0 || planned.length > 0).length;
}
