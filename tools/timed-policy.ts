import { number, object, parseJson, pipe, record, safeParse, string } from "valibot";

const costly = [
  /^blood\/(?:core|schema|wasm)\/.*\.blood$/u,
  /^packages\/[^/]+\/(?:gen|src)\//u,
  /^proto\/(?:gen|ts)\/.*\.ts$/u,
];

const versions = new Map([
  ["tools/toolchain.ts", /^const (?:blood|wasi)Version = .*$/gmu],
  ["pnpm-lock.yaml", /^ {2}ws@.*$/gmu],
]);

const budget = "lab/bench/budget.json";

const Budget = pipe(
  string(),
  parseJson(),
  object({
    workloads: record(string(), record(string(), object({ counts: record(string(), number()) }))),
  }),
);

function readCounts(text: string): Map<string, number> | undefined {
  const { success, output } = safeParse(Budget, text);

  return success
    ? new Map(
        Object.entries(output.workloads).flatMap(([workload, steps]) =>
          Object.entries(steps).flatMap(([step, { counts }]) =>
            Object.entries(counts).map(([name, count]) => [
              JSON.stringify([workload, step, name]),
              count,
            ]),
          ),
        ),
      )
    : undefined;
}

function hasLargerNumber(before: string, after: string): boolean {
  const [old, now] = [readCounts(before), readCounts(after)];

  return (
    old === undefined ||
    now === undefined ||
    [...old].some(([name, count]) => (now.get(name) ?? 0) > count)
  );
}

export async function isCostly(
  path: string,
  read: () => Promise<{ before: string; after: string }>,
): Promise<boolean> {
  const version = versions.get(path);

  if (version !== undefined) {
    const { before, after } = await read();

    return String(before.match(version)) !== String(after.match(version));
  }

  if (path === budget) {
    const { before, after } = await read();

    return hasLargerNumber(before, after);
  }

  return costly.some((pattern) => pattern.test(path));
}

export type Report = { old: string; new: string; answer: string };

export function readReport(text: string): Report | undefined {
  const side = (name: string): string | undefined =>
    new RegExp(`^- \\*\\*${name}:\\*\\* (?<commit>[0-9a-f]{40}), `, "mu").exec(text)?.groups?.[
      "commit"
    ];

  const [old, now] = [side("old"), side("new")];

  const answer = /^\*\*(?<answer>Not worse|Worse|Cannot tell)\.\*\*/mu.exec(text)?.groups?.[
    "answer"
  ];

  const saysNothing = old === now || /^- \*\*Planted in new:\*\*/mu.test(text);

  return old === undefined || now === undefined || answer === undefined || saysNothing
    ? undefined
    : { old, new: now, answer };
}
