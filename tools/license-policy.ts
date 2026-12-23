import parseSpdx from "spdx-expression-parse";
import { array, object, parse, record, string } from "valibot";

export type Dependency = { name: string; license: string };

const allowed = new Set([
  "0BSD",
  "Apache-2.0",
  "Apache-2.0 WITH LLVM-exception",
  "BSD-2-Clause",
  "BSD-3-Clause",
  "BlueOak-1.0.0",
  "CC0-1.0",
  "ISC",
  "MIT",
  "MIT-0",
  "Unicode-3.0",
  "Unlicense",
  "Zlib",
]);

export type Exception = { packages: RegExp; license: string; reason: string };

export const exceptions: Array<Exception> = [
  {
    packages: /^lightningcss(?:-[a-z0-9-]+)?$/u,
    license: "MPL-2.0",
    reason: "Vite uses it to build CSS. It is a development tool, and we never ship its code",
  },
  {
    packages: /^spdx-exceptions$/u,
    license: "CC-BY-3.0",
    reason: "A list of license names that only the license check reads. We never ship it",
  },
];

function isAllowed(expression: parseSpdx.Info): boolean {
  if ("conjunction" in expression) {
    const sides = [expression.left, expression.right];

    return expression.conjunction === "or" ? sides.some(isAllowed) : sides.every(isAllowed);
  }

  const { license, exception } = expression;

  return allowed.has(exception === undefined ? license : `${license} WITH ${exception}`);
}

function readExpression(license: string): parseSpdx.Info | undefined {
  try {
    return parseSpdx(license);
  } catch {
    return undefined;
  }
}

export function findBadLicenses(dependencies: Array<Dependency>): Array<Dependency> {
  return dependencies.filter(({ name, license }) => {
    const expression = readExpression(license);

    return !(
      (expression !== undefined && isAllowed(expression)) ||
      exceptions.some((rule) => rule.license === license && rule.packages.test(name))
    );
  });
}

const PnpmLicenses = record(string(), array(object({ name: string() })));

export function readPnpmLicenses(json: string): Array<Dependency> {
  return Object.entries(parse(PnpmLicenses, JSON.parse(json))).flatMap(([license, packages]) =>
    packages.map(({ name }) => ({ name, license })),
  );
}
