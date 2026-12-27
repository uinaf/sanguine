import type { Break } from "./break.ts";
import type { Check } from "./check.ts";
import { groups, promises } from "./promises.ts";
import { type Seen, seen } from "./seen.ts";

const repository = "https://github.com/uinaf/sanguine";
const runs = `${repository}/actions/workflows/after-merge.yml?query=branch%3Amain`;

type Section = { readonly title: string; readonly rules: ReadonlyArray<string> };

function plain(text: string): string {
  return text.replaceAll(/[\\`*_[\]<>|]/gu, String.raw`\$&`);
}

export function anchor(title: string): string {
  return title
    .toLowerCase()
    .replaceAll(/[^\p{L}\p{N}\s_-]/gu, "")
    .replaceAll(/\s/gu, "-");
}

const link = (text: string, to: string): string => `[${plain(text)}](${to})`;
const linkIssue = (number: number): string => link(`#${number}`, `${repository}/issues/${number}`);

export function readSections(rules: string): Array<Section> {
  const listed = new Set<string>();

  return rules
    .split(/^## /mu)
    .slice(1)
    .map((part) => ({
      title: part.split("\n", 1)[0] ?? "",
      rules: [...part.matchAll(/^- (?:\*\*)?([A-Z]\d+)\./gmu)].flatMap(([, id = ""]) => {
        if (listed.has(id)) {
          return [];
        }

        listed.add(id);

        return [id];
      }),
    }))
    .filter((section) => section.rules.length > 0);
}

function linkCheck(check: Check): string {
  return check.tag === "test"
    ? link(check.name, `../${check.file}`)
    : `the script ${link(check.file, `../${check.file}`)}`;
}

function linkSeen({ test, open = [], why }: Seen, isKept: boolean): string {
  const [file = "", ...titles] = test?.split(" > ") ?? [];
  const issues = open.map(linkIssue).join(" and ");
  const hasCheck = test !== undefined || isKept;

  return [
    ...(test === undefined ? [] : [link(titles.join(" > "), `../${file}`)]),
    ...(open.length === 0 ? [] : [`${hasCheck ? "Partly built" : "Not built"}: ${issues}`]),
    ...(why === undefined
      ? []
      : [
          open.length === 0 && !hasCheck
            ? `Definition without a separate test: ${why}.`
            : `Note: ${why}.`,
        ]),
  ].join("<br>");
}

const caughtOnes = (breaks: ReadonlyArray<Break>): Array<Break> =>
  breaks.filter(({ expect }) => expect === undefined);

export type RuleCoverage = {
  readonly kept: ReadonlyArray<string>;
  readonly tested: ReadonlyArray<string>;
  readonly partial: ReadonlyArray<string>;
  readonly unbuilt: ReadonlyArray<string>;
  readonly definitions: ReadonlyArray<string>;
};

/** What the source says about each rule: a kept break, one test, a gap, or a definition. */
export function coverageOf(
  breaks: ReadonlyArray<Break>,
  rules: ReadonlyArray<string>,
  said: Readonly<Record<string, Seen>> = seen,
): RuleCoverage {
  const withBreak = new Set(caughtOnes(breaks).flatMap(({ rules: named }) => named));

  const coverage: {
    kept: Array<string>;
    tested: Array<string>;
    partial: Array<string>;
    unbuilt: Array<string>;
    definitions: Array<string>;
  } = { kept: [], tested: [], partial: [], unbuilt: [], definitions: [] };

  for (const rule of rules) {
    const note = said[rule];
    const hasTest = withBreak.has(rule) || note?.test !== undefined;

    if ((note?.open?.length ?? 0) > 0) {
      (hasTest ? coverage.partial : coverage.unbuilt).push(rule);
    } else if (withBreak.has(rule)) {
      coverage.kept.push(rule);
    } else if (note?.test !== undefined) {
      coverage.tested.push(rule);
    } else {
      coverage.definitions.push(rule);
    }
  }

  return coverage;
}

function describeCoverage(coverage: RuleCoverage): string {
  const counts = [
    coverage.kept.length,
    coverage.tested.length,
    coverage.partial.length,
    coverage.unbuilt.length,
    coverage.definitions.length,
  ];

  const total = counts.reduce((sum, count) => sum + count, 0);

  const isComplete =
    coverage.partial.length + coverage.unbuilt.length + coverage.definitions.length === 0;

  return [
    `Of the ${total} rules, ${coverage.kept.length} have a kept break and no listed gap, ${coverage.tested.length} were tested once by hand with no listed gap, ${coverage.partial.length} are partly built, ${coverage.unbuilt.length} are not built, and ${coverage.definitions.length} are definitions without separate tests.`,
    ...(coverage.partial.length === 0
      ? []
      : ["A partly built rule also has a kept break or a test."]),
    ...(isComplete ? [] : ["**This page is not a claim that every rule is built or tested yet.**"]),
  ].join(" ");
}

/** A rule needs a kept break or a line in `seen.ts`, and a second word about it would grow old. */
export function findOdd(
  breaks: ReadonlyArray<Break>,
  sections: ReadonlyArray<Section>,
): Array<string> {
  const kept = new Set(caughtOnes(breaks).flatMap(({ rules }) => rules));
  const rules = sections.flatMap((section) => section.rules);

  return [
    ...rules.flatMap((rule) =>
      kept.has(rule) || seen[rule] !== undefined
        ? []
        : [`no break names ${rule}, so seen.ts must say how it is checked`],
    ),
    ...Object.entries(seen).flatMap(([rule, { test, open, why }]) => {
      if (test === undefined && open === undefined && why === undefined) {
        return [`seen.ts says nothing about ${rule}`];
      }

      if (!rules.includes(rule)) {
        return [`seen.ts names ${rule}, and there is no such rule`];
      }

      return kept.has(rule) && open === undefined
        ? [`a break names ${rule}, so take it out of seen.ts`]
        : [];
    }),
  ];
}

function describeRule(
  rule: string,
  breaks: ReadonlyArray<Break>,
  said: Readonly<Record<string, Seen>>,
): string {
  const checks = breaks.flatMap(({ rules, check }) =>
    rules.includes(rule) ? [`${linkCheck(check)} (kept)`] : [],
  );

  const note = said[rule];

  return `| ${rule} | ${[...new Set(checks), ...(note === undefined ? [] : [linkSeen(note, checks.length > 0)])].join("<br>")} |`;
}

function describePromise(promise: string, id: string, breaks: ReadonlyArray<Break>): string {
  const mine = Map.groupBy(
    breaks.filter((each) => each.promise === id),
    ({ check }) => linkCheck(check),
  );

  return [
    `#### ${plain(promise)}`,
    [...mine]
      .map(([check, caught]) =>
        [
          `- Checked by: ${check}`,
          ...caught.map(
            ({ what, name }) =>
              `  - Caught this mistake: ${link(what, `../lab/guard/breaks/${name}.patch`)}`,
          ),
        ].join("\n"),
      )
      .join("\n"),
  ].join("\n\n");
}

function describeGroup(group: (typeof groups)[number], breaks: ReadonlyArray<Break>): string {
  const mine = promises
    .filter((each) => each.group === group.id)
    .map(({ id, promise }) => describePromise(promise, id, breaks));

  const list =
    "isFolded" in group
      ? ["<details>", `<summary>${mine.length} promises</summary>`, ...mine, "</details>"]
      : mine;

  return [`### ${group.title}`, group.about, ...list].join("\n\n");
}

export function writePage(
  all: ReadonlyArray<Break>,
  rules: string,
  said: Readonly<Record<string, Seen>> = seen,
): string {
  const breaks = caughtOnes(all);
  const sections = readSections(rules);

  const coverage = coverageOf(
    breaks,
    sections.flatMap(({ rules: named }) => named),
    said,
  );

  return `${[
    "# What we promise, and how we check it",
    "<!-- `pnpm guard --page` writes this file. Do not edit it. -->",
    "When people and agents edit a canvas together, nobody should lose work. This page lists what we promise about that, and shows for each promise how you can check that we keep it.",
    '**A green test alone does not tell you much,** because a test can also pass when it checks nothing. So we test our tests. We make a mistake in a copy of our code on purpose, for example "say saved before anything is stored". Then the test for that promise has to fail. If it still passes, the test is no good, and we hear of it.',
    `A machine does this again with every mistake on this page when our code changes. Changes that come soon after each other can share one run. [Here are its last runs](${runs}). To do it yourself, run \`pnpm guard\` in a checkout. It takes about 15 minutes.`,
    "Under each promise you find the test that checks it, and the mistakes that this test caught. Each link to a mistake shows the lines that we changed.",
    "[CI](../.github/workflows/ci.yml) runs `pnpm verify` on each change: the tests, browser checks, model checks and tools, except the deliberate breaks and the longest random runs. [The after-merge workflow](../.github/workflows/after-merge.yml) runs `pnpm guard`. [The daily workflow](../.github/workflows/daily.yml) runs the longer random stories and browser runs. [AGENTS.md](../AGENTS.md) names the check for each change. This page is generated from [the rules](rules.md), the breaks in [lab/guard](../lab/guard/README.md), and [seen.ts](../lab/guard/seen.ts).",
    describeCoverage(coverage),
    "## The promises",
    ...groups.map((group) => describeGroup(group, breaks)),
    "## The rules",
    "[The rules](rules.md) say exactly how saving, reconnecting and undo have to work. A rule that is built has a test, and we have seen that test fail with the rule taken out. **Kept** means that the mistake is in the list above, so the machine makes it again. For the others we did it once, by hand. The table also says which rules are partly built, not built, or definitions without a separate test.",
    ...sections.map((section) =>
      [
        `### ${link(section.title, `rules.md#${anchor(section.title)}`)}`,
        [
          "| Rule | Its test |\n| --- | --- |",
          ...section.rules.map((rule) => describeRule(rule, breaks, said)),
        ].join("\n"),
      ].join("\n\n"),
    ),
  ].join("\n\n")}\n`;
}
