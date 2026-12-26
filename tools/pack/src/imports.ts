import { parseSync } from "vite-plus";

import { CouldNotRun } from "../../exit.ts";

const isOwn = (from: string): boolean => from.startsWith(".") || from.startsWith("@sanguine.build");

const readText = (code: string): string | null =>
  /^(?<quote>["'`])(?<from>[^$]*)\k<quote>$/u.exec(code)?.groups?.["from"] ?? null;

/**
 * Where a file takes code of ours from: a package, or a file beside it. `null` stands for an `import()`
 * whose address is not a plain text.
 */
export function ownImportsIn(path: string, source: string): ReadonlyArray<string | null> {
  const { module, errors } = parseSync(path, source);

  if (errors.length > 0) {
    throw new CouldNotRun(`cannot read ${path}: ${errors[0]?.message ?? ""}`);
  }

  const fixed = [
    ...module.staticImports.map(({ start, moduleRequest }) => ({
      start,
      from: moduleRequest.value,
    })),
    ...module.staticExports.flatMap(({ start, entries }) =>
      entries
        .slice(0, 1)
        .flatMap(({ moduleRequest }) =>
          moduleRequest === null ? [] : [{ start, from: moduleRequest.value }],
        ),
    ),
    ...module.dynamicImports.map(({ start, moduleRequest }) => ({
      ...{ start, from: readText(source.slice(moduleRequest.start, moduleRequest.end)) },
    })),
  ];

  return fixed
    .toSorted((one, other) => one.start - other.start)
    .flatMap(({ from }) => (from === null || isOwn(from) ? [from] : []));
}
