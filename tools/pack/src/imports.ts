import { is, string } from "valibot";
import { parseSync } from "vite-plus";

import { CouldNotRun } from "../../exit.ts";

function parse(path: string, source: string) {
  const parsed = parseSync(path, source);
  const [error] = parsed.errors;

  if (error !== undefined) {
    throw new CouldNotRun(`cannot read ${path}: ${error.message}`);
  }

  return parsed;
}

function readText(path: string, code: string): string | null {
  const [only] = parse(path, `(${code})`).program.body;

  if (only?.type !== "ExpressionStatement") {
    return null;
  }

  const { expression } = only;
  const inside = expression.type === "ParenthesizedExpression" ? expression.expression : expression;

  if (inside.type === "Literal" && "value" in inside && inside.raw !== null) {
    return is(string(), inside.value) ? inside.value : null;
  }

  return inside.type === "TemplateLiteral" && inside.expressions.length === 0
    ? (inside.quasis[0]?.value.cooked ?? null)
    : null;
}

/**
 * Where a script takes code from. `null` stands for an `import()` whose address is not one plain text,
 * so nobody knows it before it runs.
 */
export function importsIn(path: string, source: string): ReadonlyArray<string | null> {
  const { staticImports, staticExports, dynamicImports } = parse(path, source).module;

  return [
    ...staticImports.map(({ moduleRequest }) => moduleRequest.value),
    ...staticExports.flatMap(({ entries }) =>
      entries.flatMap(({ moduleRequest }) => (moduleRequest === null ? [] : [moduleRequest.value])),
    ),
    ...dynamicImports.map(({ moduleRequest: { start, end } }) =>
      readText(path, source.slice(start, end)),
    ),
  ];
}
