import { globSync, lstatSync, readFileSync, readlinkSync, realpathSync, statSync } from "node:fs";
import { isBuiltin } from "node:module";
import { dirname, join, relative, resolve } from "node:path";
import {
  array,
  boolean,
  type GenericSchema,
  is,
  lazy,
  looseObject,
  null_,
  optional,
  parse,
  record,
  string,
  union,
} from "valibot";
import { type ESTree, parseSync, Visitor } from "vite-plus";

const NEVER_SHIPS = /^(?:tools|model|lab|examples|apps\/www)(?:\/|$)/u;
const BLOOD = "blood";
const CORE = { file: "blood/dist/core.wasm", folder: "packages/core" };
const CORE_ENTRY = "@sanguine.build/core/core.wasm";
const FINDS_CORE = `import.meta.resolve("${CORE_ENTRY}")`;
const BESIDE_CORE = 'new URL("../core.wasm", import.meta.url)';
const CHECKER_ENTRY = "@sanguine.build/checker/worker";
const FINDS_CHECKER = `import.meta.resolve("${CHECKER_ENTRY}")`;
const PAGE = "@sanguine.build/client";
const RUNS_AT_INSTALL = ["preinstall", "install", "postinstall"] as const;

const MAY_LOAD = new Set([
  "packages/testing/src/process.ts > node:child_process",
  "packages/checker/src/thread.ts > node:worker_threads",
  "packages/checker/src/worker.ts > node:worker_threads",
]);

const LOADERS = /^(?:node:)?(?:module|child_process|worker_threads|cluster|vm)$/u;
const OTHER_FOLDER = /^(?:workspace:(?![\w.~^*-]*$)|link:|file:|portal:)/u;
const MODULE = /\.[cm]?[jt]sx?$/u;

type Target = null | boolean | string | ReadonlyArray<Target> | { readonly [key: string]: Target };

const target: GenericSchema<Target> = lazy(() =>
  union([null_(), boolean(), string(), array(target), record(string(), target)]),
);

const targets = optional(target);
const names = optional(record(string(), string()), {});

const entryFields = {
  exports: targets,
  bin: targets,
  main: targets,
  module: targets,
  browser: targets,
  types: targets,
  typings: targets,
};

const manifest = looseObject({
  ...entryFields,
  name: string(),
  publishConfig: optional(looseObject(entryFields), {}),
  scripts: names,
  dependencies: names,
  peerDependencies: names,
  optionalDependencies: names,
});

const pathsIn = (from: Target | undefined): ReadonlyArray<string> => {
  if (is(string(), from)) {
    return [from];
  }

  if (from === undefined || from === null || is(boolean(), from)) {
    return [];
  }

  return Object.values(from).flatMap((inner) => pathsIn(inner));
};

interface Package {
  readonly folder: string;
  readonly name: string;
  readonly open: ReadonlyArray<string>;
  readonly entries: ReadonlyArray<string>;
  readonly dependencies: ReadonlyMap<string, string>;
  readonly atInstall: ReadonlyArray<string>;
}

const readPackage = (root: string, path: string): Package => {
  const read = parse(manifest, JSON.parse(readFileSync(join(root, path), "utf8")));
  const { publishConfig: published } = read;

  const places = [read, published].flatMap((from) =>
    [
      from.exports,
      from.bin,
      from.main,
      from.module,
      from.browser,
      from.types,
      from.typings,
    ].flatMap((field) => pathsIn(field)),
  );

  return {
    folder: dirname(path),
    name: read.name,
    open: [read.exports, read.bin].flatMap((field) => pathsIn(field)),
    entries: [...new Set(places)],
    dependencies: new Map(
      [read.dependencies, read.peerDependencies, read.optionalDependencies].flatMap((from) =>
        Object.entries(from),
      ),
    ),
    atInstall: RUNS_AT_INSTALL.filter((script) => script in read.scripts),
  };
};

interface Imports {
  readonly followed: ReadonlyArray<string>;
  readonly hidden: ReadonlyArray<string>;
  readonly findsCore: boolean;
}

const importsOf = (path: string, source: string): Imports => {
  const followed: Array<string> = [];
  const hidden: Array<string> = [];
  const known = new Set<number>();
  const beside: Array<readonly [from: number, to: number]> = [];
  const { program, comments, errors } = parseSync(path, source);

  const follow = (from: ESTree.Node | null | undefined): void => {
    if (from?.type === "Literal" && is(string(), from.value)) {
      followed.push(from.value);
    } else if (from?.type === "TemplateLiteral" && from.expressions.length === 0) {
      followed.push(from.quasis.map(({ value }) => value.cooked ?? "").join(""));
    } else if (from !== null) {
      hidden.push("an import that is computed");
    }
  };

  new Visitor({
    ImportDeclaration: ({ source: from }) => follow(from),
    ExportNamedDeclaration: ({ source: from }) => follow(from),
    ExportAllDeclaration: ({ source: from }) => follow(from),
    ImportExpression: ({ source: from }) => follow(from),
    TSImportType: ({ source: from }) => follow(from),
    TSExternalModuleReference: ({ expression }) => follow(expression),
    CallExpression: ({ callee, arguments: [first] }) => {
      if (callee.type === "Identifier" && callee.name === "require") {
        known.add(callee.start);
        follow(first);
      }
    },
    Identifier: ({ name, start }) => {
      if (name === "require" && !known.has(start)) {
        hidden.push("a use of require that is no call");
      }
    },
    NewExpression: ({ start, end }) => {
      if (source.slice(start, end) === BESIDE_CORE) {
        beside.push([start, end]);
        followed.push("../core.wasm");
      }
    },
    MetaProperty: ({ meta, start }) => {
      if (beside.some(([from, to]) => from < start && start < to)) {
        return;
      }

      if (source.startsWith(FINDS_CORE, start)) {
        followed.push(CORE_ENTRY);
      } else if (source.startsWith(FINDS_CHECKER, start)) {
        followed.push(CHECKER_ENTRY);
      } else if (meta.name === "import") {
        hidden.push("import.meta");
      }
    },
  }).visit(program);

  if (errors.length > 0) {
    hidden.push("a syntax error");
  }

  if (comments.some(({ value }) => /^\/\s*<reference\b/u.test(value))) {
    hidden.push("a reference in a comment");
  }

  return { followed, hidden, findsCore: followed.includes(CORE_ENTRY) };
};

const packageIn = (specifier: string): string => /^(?:@[^/]+\/)?[^/]+/u.exec(specifier)?.[0] ?? "";

const isLinkToNothing = (path: string, to: string): boolean =>
  lstatSync(path, { throwIfNoEntry: false })?.isSymbolicLink() === true &&
  resolve(realpathSync(dirname(path)), readlinkSync(path)) === to &&
  lstatSync(to, { throwIfNoEntry: false }) === undefined;

const isFile = (path: string): boolean =>
  statSync(path, { throwIfNoEntry: false })?.isFile() === true;

export interface Shipped {
  readonly reached: ReadonlySet<string>;
  /** What a page loads: all files behind the entries of the client. */
  readonly onPage: ReadonlySet<string>;
  readonly problems: ReadonlyArray<string>;
}

/** Follows every import from what the shipped packages of a workspace publish or run. */
export const followShipped = (folder: string): Shipped => {
  const root = realpathSync(folder);
  const reached = new Set<string>();
  const problems: Array<string> = [];
  const loads = new Map<string, ReadonlyArray<string>>();
  const findCore = new Set<string>();

  const packages = globSync("**/package.json", {
    cwd: root,
    exclude: (name) => /(?:^|\/)(?:node_modules|dist|\.[^/]+)$/u.test(name),
  })
    .toSorted()
    .map((path) => readPackage(root, path));

  const shipped = packages.filter(
    ({ folder: at, entries }) =>
      at !== "." && !NEVER_SHIPS.test(at) && (at !== BLOOD || entries.length > 0),
  );

  const kept = new Set(packages.filter((one) => !shipped.includes(one)).map(({ name }) => name));

  const ownerOf = (path: string): Package | undefined =>
    packages
      .filter(({ folder: at }) => path.startsWith(`${at}/`))
      .toSorted((a, b) => b.folder.length - a.folder.length)[0];

  const placeOf = (path: string): string =>
    relative(root, isFile(path) ? realpathSync(path) : path);

  const entriesOf = (name: string): ReadonlyArray<string> =>
    shipped
      .filter((one) => one.name === name)
      .flatMap(({ folder: at, entries }) =>
        entries.map((entry) => placeOf(resolve(root, at, entry))),
      );

  const visit = (path: string, trail: ReadonlyArray<string>, from: Package | undefined): void => {
    const steps = [...trail, relative(root, path)];
    const refuse = (why: string): void => void problems.push(`${steps.join(" > ")}: ${why}`);

    const isOfCore = from?.folder === CORE.folder;

    if (isOfCore && isLinkToNothing(path, join(root, CORE.file))) {
      reached.add(CORE.file);

      return;
    }

    if (!isFile(path)) {
      refuse("is not there");

      return;
    }

    const real = realpathSync(path);
    const at = relative(root, real);

    if (NEVER_SHIPS.test(at) || at.startsWith("..")) {
      refuse("never ships");

      return;
    }

    if (isOfCore && at === CORE.file) {
      reached.add(at);

      return;
    }

    const owner = ownerOf(at);

    if (owner !== from) {
      refuse("is a file of another package");

      return;
    }

    if (reached.has(at)) {
      return;
    }

    reached.add(at);

    if (at.endsWith(".json")) {
      return;
    }

    if (!MODULE.test(at)) {
      refuse("cannot be followed, it is no module");

      return;
    }

    const { followed, hidden, findsCore } = importsOf(at, readFileSync(real, "utf8"));

    loads.set(
      at,
      followed.flatMap((specifier) =>
        /^\.\.?(?:\/|$)/u.test(specifier)
          ? [placeOf(resolve(dirname(real), specifier))]
          : entriesOf(packageIn(specifier)),
      ),
    );

    if (findsCore) {
      findCore.add(at);
    }

    for (const what of hidden) {
      refuse(`cannot be followed, it has ${what}`);
    }

    for (const specifier of followed) {
      if (/^\.\.?(?:\/|$)/u.test(specifier)) {
        visit(resolve(dirname(real), specifier), steps, owner);
        continue;
      }

      if (LOADERS.test(specifier) && !MAY_LOAD.has(`${at} > ${specifier}`)) {
        refuse(`cannot be followed, ${specifier} loads code by name`);
        continue;
      }

      const name = packageIn(specifier);

      if (kept.has(name)) {
        refuse(`imports ${specifier}, which never ships`);
      } else if (!isBuiltin(specifier) && name !== owner?.name && !owner?.dependencies.has(name)) {
        refuse(`cannot be followed, ${specifier} is no dependency of its package`);
      }
    }
  };

  for (const one of shipped) {
    const { folder: at, open, entries, dependencies, atInstall } = one;
    const manifestAt = `${at}/package.json`;

    if (open.length === 0) {
      problems.push(`${manifestAt}: names no exports and no bin`);
    }

    for (const script of atInstall) {
      problems.push(`${manifestAt}: cannot be followed, it runs ${script}`);
    }

    for (const [name, version] of dependencies) {
      if (kept.has(name) || OTHER_FOLDER.test(version)) {
        problems.push(`${manifestAt}: depends on ${name} at ${version}, which never ships`);
      }
    }

    for (const entry of entries) {
      visit(resolve(root, at, entry), [manifestAt], one);
    }
  }

  const onPage = new Set<string>();

  const loadInPage = (at: string, trail: ReadonlyArray<string>): void => {
    if (onPage.has(at)) {
      return;
    }

    const steps = [...trail, at];

    onPage.add(at);

    if (findCore.has(at)) {
      problems.push(`${steps.join(" > ")}: names core.wasm, and a page loads it`);
    }

    for (const next of loads.get(at) ?? []) {
      loadInPage(next, steps);
    }
  };

  for (const entry of entriesOf(PAGE)) {
    loadInPage(entry, [PAGE]);
  }

  return { reached, onPage, problems };
};
