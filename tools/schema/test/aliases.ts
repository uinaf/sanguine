import { globSync, readFileSync } from "node:fs";
import { basename, dirname, join, posix } from "node:path";
import { looseObject, optional, parseJson, pipe, safeParse, string, unknown } from "valibot";

const Config = looseObject({
  extends: optional(unknown()),
  compilerOptions: optional(
    looseObject({ paths: optional(unknown()), baseUrl: optional(unknown()) }),
    {},
  ),
});

const Manifest = looseObject({ imports: optional(unknown()) });
const ROOT = "tsconfig.json";
const INSTEAD = "import by the name of the package instead";
const UNREAD = "is no plain JSON, so nobody checks it";

const problemsIn = (path: string, source: string): ReadonlyArray<string> => {
  if (basename(path) === "package.json") {
    const read = safeParse(pipe(string(), parseJson(), Manifest), source);

    if (!read.success) {
      return [UNREAD];
    }

    return read.output.imports === undefined ? [] : [`has imports: ${INSTEAD}`];
  }

  const read = safeParse(pipe(string(), parseJson(), Config), source);

  if (!read.success) {
    return [UNREAD];
  }

  const { extends: other, compilerOptions } = read.output;
  const isInRoot = dirname(path) === ".";
  const allowed = posix.relative(dirname(path), ROOT);

  return [
    ...(["paths", "baseUrl"] as const).flatMap((name) =>
      compilerOptions[name] === undefined ? [] : [`has ${name}: ${INSTEAD}`],
    ),
    ...(other === undefined || (other === allowed && !isInRoot)
      ? []
      : [
          `extends ${JSON.stringify(other)}: ${isInRoot ? "a file in the root extends nothing" : `it may extend only the root file, "${allowed}"`}`,
        ]),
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
      problemsIn(path, readFileSync(join(root, path), "utf8")).map((what) => `${path} ${what}`),
    );
