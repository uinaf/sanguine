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

function hasLargerNumber(before: unknown, after: unknown): boolean {
  if (typeof before === "number" && typeof after === "number") {
    return after > before;
  }

  if (typeof before !== "object" || typeof after !== "object" || before === null) {
    return false;
  }

  const now = new Map(Object.entries(after ?? {}));

  return Object.entries(before).some(([key, value]) => hasLargerNumber(value, now.get(key)));
}

function readJson(text: string): { value: unknown } | undefined {
  try {
    return { value: JSON.parse(text) };
  } catch {
    return undefined;
  }
}

/** Whether a change of this file can cost time or memory. It reads the content only if it must. */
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
    const [old, now] = [before, after].map(readJson);

    return old === undefined || now === undefined || hasLargerNumber(old.value, now.value);
  }

  return costly.some((pattern) => pattern.test(path));
}

export type Report = { old: string; new: string; answer: string };

/** Reads what `lab/bench/time/main.ts` prints. A planted build says nothing about a change. */
export function readReport(text: string): Report | undefined {
  const side = (name: string): string | undefined =>
    new RegExp(`^- \\*\\*${name}:\\*\\* (?<commit>[0-9a-f]{40}), `, "mu").exec(text)?.groups?.[
      "commit"
    ];

  const [old, now] = [side("old"), side("new")];
  const answer = /^\*\*(?<answer>Not worse|Worse|Cannot tell)\.\*\*/mu.exec(text)?.groups?.["answer"];

  return old === undefined || now === undefined || answer === undefined || old === now
    ? undefined
    : /^- \*\*Planted in new:\*\*/mu.test(text)
      ? undefined
      : { old, new: now, answer };
}
