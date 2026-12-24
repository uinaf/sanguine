import { globSync, readFileSync } from "node:fs";
import { basename, join } from "node:path";
import {
  array,
  looseObject,
  optional,
  parseJson,
  pipe,
  safeParse,
  string,
  union,
  unknown,
} from "valibot";

const Config = looseObject({
  extends: optional(union([string(), array(string())]), []),
  compilerOptions: optional(
    looseObject({ paths: optional(unknown()), baseUrl: optional(unknown()) }),
    {},
  ),
});

const Manifest = looseObject({ imports: optional(unknown()) });
const UNREAD = "is no plain JSON, so nobody checks it";
const CHECKED = /^\.\.?\/(?!.*node_modules)(?:.*\/)?[jt]sconfig[^/]*\.json$/u;

const problemsIn = (path: string, source: string): ReadonlyArray<string> => {
  if (basename(path) === "package.json") {
    const read = safeParse(pipe(string(), parseJson(), Manifest), source);

    if (!read.success) {
      return [UNREAD];
    }

    return read.output.imports === undefined ? [] : ["has imports"];
  }

  const read = safeParse(pipe(string(), parseJson(), Config), source);

  if (!read.success) {
    return [UNREAD];
  }

  const { extends: from, compilerOptions } = read.output;

  return [
    ...(["paths", "baseUrl"] as const).flatMap((name) =>
      compilerOptions[name] === undefined ? [] : [`has ${name}`],
    ),
    ...[from].flat().flatMap((other) => (CHECKED.test(other) ? [] : [`extends ${other}`])),
  ];
};

/** Every way in the workspace to give a module a second name, which a check of imports cannot see. */
export const findAliases = (root: string): ReadonlyArray<string> =>
  globSync(["**/package.json", "**/{js,ts}config*.json"], {
    cwd: root,
    exclude: (name) => /(?:^|\/)(?:node_modules|dist|\.[^/]+)$/u.test(name),
  })
    .toSorted()
    .flatMap((path) =>
      problemsIn(path, readFileSync(join(root, path), "utf8")).map(
        (what) => `${path} ${what}: import by the name of the package instead`,
      ),
    );
