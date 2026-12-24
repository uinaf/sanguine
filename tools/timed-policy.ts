import { number, object, parseJson, pipe, record, safeParse, string } from "valibot";

import { readVisible } from "./review-policy.ts";

const costly = [
  /^blood\/(?:core|schema|wasm)\/.*\.blood$/u,
  /^packages\/[^/]+\/(?!test\/|README\.md$|tsconfig\.json$|vite\.config\.ts$)/u,
  /^proto\/(?:(?:gen|ts)\/.*\.ts|package\.json)$/u,
  /^tools\/(?:blood|build|built)\.ts$/u,
];

const readTools = (text: string): Array<string> =>
  [
    ...text.matchAll(
      /^const (?:blood|wasi)Version = "[^"]*"|\$\{(?:blood|wasi)Release\}.*\n +sha256: "[^"]*"/gmu,
    ),
  ].map(([found]) => found);

const readLocked = (text: string): Array<string> =>
  [
    ...text.matchAll(/^ {2}(?<importer>\S+):\n {4}dependencies:\n(?<entries>(?: {6}.*\n)+)/gmu),
  ].flatMap(({ groups: { importer = "", entries = "" } = {} }) =>
    [
      ...entries.matchAll(
        /^ {6}(?<name>\S+):\n {8}specifier: .*\n {8}version: (?<version>[^(\n]+)/gmu,
      ),
    ].flatMap(({ groups: { name = "", version = "" } = {} }) =>
      name === "ws" || importer.startsWith("packages/") ? [`${importer} ${name} ${version}`] : [],
    ),
  );

const Budget = pipe(
  string(),
  parseJson(),
  object({
    workloads: record(string(), record(string(), object({ counts: record(string(), number()) }))),
  }),
);

function readCounts(text: string): Map<string, { at: string; name: string; count: number }> {
  const { success, output } = safeParse(Budget, text);

  return new Map(
    Object.entries(success ? output.workloads : {}).flatMap(([workload, steps]) =>
      Object.entries(steps).flatMap(([step, { counts }]) =>
        Object.entries(counts).map(([name, count]) => [
          JSON.stringify([workload, step, name]),
          { at: JSON.stringify([workload, step]), name, count },
        ]),
      ),
    ),
  );
}

function hasLargerCount(before: string, after: string): boolean {
  const [old, now] = [readCounts(before), readCounts(after)];
  const gone = [...old].flatMap(([key, count]) => (now.has(key) ? [] : [count]));

  return [...now].some(([key, { at, name, count }]) => {
    const same = old.get(key);

    return (same === undefined ? gone : [same]).some(
      (each) => (each.name === name || each.at === at) && each.count < count,
    );
  });
}

const differs =
  (read: (text: string) => Array<string>) =>
  (before: string, after: string): boolean =>
    String(read(before)) !== String(read(after));

const compared = new Map([
  ["tools/toolchain.ts", differs(readTools)],
  ["pnpm-lock.yaml", differs(readLocked)],
  ["lab/bench/budget.json", hasLargerCount],
]);

export async function isCostly(
  path: string,
  read: () => Promise<[before: string, after: string]>,
): Promise<boolean> {
  const compare = compared.get(path);

  return compare === undefined
    ? costly.some((pattern) => pattern.test(path))
    : compare(...(await read()));
}

export type Report = { old: string; new: string; answer: string };

/** Reads the one report that a comment shows, also when it is folded. */
export function readReport(text: string): Report | undefined {
  const visible = readVisible(text);

  const readOnly = (line: RegExp): string | undefined => {
    const [found, ...others] = visible.matchAll(line);

    return others.length === 0 ? found?.groups?.["value"] : undefined;
  };

  const old = readOnly(/^- \*\*old:\*\* (?<value>[0-9a-f]{40}), /gmu);
  const now = readOnly(/^- \*\*new:\*\* (?<value>[0-9a-f]{40}), /gmu);
  const answer = readOnly(/^\*\*(?<value>Not worse|Worse|Cannot tell)\.\*\*/gmu);
  const isPlanted = /^- \*\*Planted in new:\*\*/mu.test(visible);

  return old === undefined || now === undefined || answer === undefined || old === now || isPlanted
    ? undefined
    : { old, new: now, answer };
}
