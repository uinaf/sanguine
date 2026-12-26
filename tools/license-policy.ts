import parseSpdx from "spdx-expression-parse";
import { array, object, optional, parse, record, string } from "valibot";

export type Dependency = { name: string; license: string; shipped: boolean };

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

const developmentExceptions = [
  {
    packages: [
      "lightningcss",
      "lightningcss-darwin-arm64",
      "lightningcss-linux-arm64-gnu",
      "lightningcss-linux-x64-gnu",
    ],
    license: "MPL-2.0",
    reason: "Vite uses it to build CSS. It is a development tool, and we never ship its code",
  },
  {
    packages: ["spdx-exceptions"],
    license: "CC-BY-3.0",
    reason: "A list of license names that only the license check reads. We never ship it",
  },
  {
    packages: ["postgresql"],
    license: "PostgreSQL",
    reason:
      "The server that tests the Postgres journal. Its archive also has libraries with licenses of their own. We ship none of it",
  },
  {
    packages: ["workerd"],
    license: "Apache-2.0",
    reason:
      "The server that tests our code for Cloudflare. The program has parts of other projects with licenses of their own, and its archive does not list them. We ship none of it. Before anybody does, these parts need a review",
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
  return dependencies.filter(({ name, license, shipped }) => {
    const expression = readExpression(license);

    return !(
      (expression !== undefined && isAllowed(expression)) ||
      (!shipped &&
        developmentExceptions.some(
          (rule) => rule.license === license && rule.packages.includes(name),
        ))
    );
  });
}

const Licenses = record(string(), array(object({ name: string(), versions: array(string()) })));

function listLicenses(
  json: string,
): Array<{ name: string; license: string; versions: Array<string> }> {
  return Object.entries(parse(Licenses, JSON.parse(json))).flatMap(([license, packages]) =>
    packages.map(({ name, versions }) => ({ name, license, versions })),
  );
}

export function readLicenses(all: string, shipped: string): Array<Dependency> {
  const shippedVersions = new Set(
    listLicenses(shipped).flatMap(({ name, versions }) =>
      versions.map((version) => `${name}@${version}`),
    ),
  );

  return listLicenses(all).map(({ name, license, versions }) => ({
    name,
    license,
    shipped: versions.some((version) => shippedVersions.has(`${name}@${version}`)),
  }));
}

const Direct = optional(record(string(), object({ from: string(), version: string() })), {});
const Workspace = array(object({ name: string(), dependencies: Direct, devDependencies: Direct }));

export type WorkspacePackage = { name: string; needs: Array<string> };

export function readWorkspace(json: string): Array<WorkspacePackage> {
  return parse(Workspace, JSON.parse(json)).map(({ name, dependencies, devDependencies }) => ({
    name,
    needs: [...Object.values(dependencies), ...Object.values(devDependencies)].flatMap(
      ({ from, version }) => (version.startsWith("link:") ? [] : [from]),
    ),
  }));
}

export function findUnlisted(
  workspace: Array<WorkspacePackage>,
  dependencies: Array<Dependency>,
): Array<string> {
  const listed = new Set(dependencies.map(({ name }) => name));

  return workspace.flatMap(({ name, needs }) =>
    needs.filter((need) => !listed.has(need)).map((need) => `${need} in ${name}`),
  );
}
