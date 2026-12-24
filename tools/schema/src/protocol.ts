import { readdir, readFile } from "node:fs/promises";
import { join } from "node:path";
import { importsOf, readSchema, type Schema } from "./model.ts";
import { SchemaError, tokensOf } from "./tokens.ts";

const LIMITS = "limits.proto";
const DESCRIPTOR = "google/protobuf/descriptor.proto";
const INTERNAL = "internal/core.proto";
const VERSION = /^v[1-9][0-9]*$/u;

/** Every file that a protocol needs, as paths in proto/ and in its frozen copy. */
export const filesOf = (version: string): ReadonlyArray<string> => [
  LIMITS,
  `${version}/sanguine.proto`,
];

/** What every check says, so that nobody waits for a freeze of this file. */
export const ABOUT_INTERNAL = `proto/${INTERNAL} is internal: it is never frozen, nothing in it is stored or sent, and no protocol refers to it.`;

export const isVersion = (name: string): boolean => VERSION.test(name);

export const versionsIn = async (root: string): Promise<ReadonlyArray<string>> =>
  (await readdir(join(root, "proto"))).filter(isVersion).toSorted();

const protosIn = async (folder: string, inside = ""): Promise<ReadonlyArray<string>> => {
  const found = await readdir(join(folder, inside), { withFileTypes: true });
  const isPackage = found.some(({ name }) => name === "package.json");

  const paths = await Promise.all(
    found.map(async (entry) => {
      const path = join(inside, entry.name);

      if (entry.isDirectory()) {
        return isPackage && entry.name === "node_modules" ? [] : protosIn(folder, path);
      }

      return path.endsWith(".proto") ? [path] : [];
    }),
  );

  return paths.flat().toSorted();
};

/** Comes before every other look at the files, so that all readers cut them in the same way. */
export const checkSigns = async (root: string): Promise<void> => {
  for (const path of await protosIn(join(root, "proto"))) {
    const source = await readFile(join(root, "proto", path), "utf8");

    try {
      tokensOf(source);
    } catch (error) {
      throw new SchemaError(`proto/${path}: ${String(error)}`, { cause: error });
    }
  }
};

/** For an internal file, the version is the one of the protocol that it imports. */
export interface Protocol {
  readonly version: string;
  readonly source: string;
  readonly schema: Schema;
}

export interface Protocols {
  readonly versions: ReadonlyArray<Protocol>;
  readonly internal: Protocol | undefined;
}

const readInternal = async (root: string, versions: ReadonlyArray<Protocol>): Promise<Protocol> => {
  const source = `proto/${INTERNAL}`;
  const text = await readFile(join(root, source), "utf8");
  const imports = importsOf(text);
  const base = versions.find(({ version }) => imports.includes(`${version}/sanguine.proto`));

  if (base === undefined) {
    throw new SchemaError(`${source}: must import one protocol that is there`);
  }

  const schema = readSchema(text, base);

  if (schema.package !== "sanguine.core") {
    throw new SchemaError(`${source}: its package must be sanguine.core`);
  }

  if (schema.imports.join() !== filesOf(base.version).join()) {
    throw new SchemaError(`${source}: must import ${LIMITS}, then one protocol and nothing else`);
  }

  return { version: base.version, source, schema };
};

export const readProtocols = async (root: string): Promise<Protocols> => {
  const names = await versionsIn(root);
  const known = new Set([LIMITS, INTERNAL, ...names.flatMap(filesOf)]);
  const paths = await protosIn(join(root, "proto"));

  for (const path of paths) {
    if (!path.startsWith("frozen/") && !known.has(path)) {
      throw new SchemaError(
        `proto/${path}: a protocol is one file, sanguine.proto in the folder of its version`,
      );
    }
  }

  const limits = await readFile(join(root, "proto", LIMITS), "utf8");

  if (importsOf(limits).join() !== DESCRIPTOR) {
    throw new SchemaError(`proto/${LIMITS}: must import ${DESCRIPTOR} and nothing else`);
  }

  const versions = await Promise.all(
    names.map(async (version) => {
      const source = `proto/${version}/sanguine.proto`;
      const schema = readSchema(await readFile(join(root, source), "utf8"));

      if (schema.package !== `sanguine.${version}`) {
        throw new SchemaError(`${source}: its package must be sanguine.${version}`);
      }

      if (schema.imports.join() !== LIMITS) {
        throw new SchemaError(`${source}: must import ${LIMITS} and nothing else`);
      }

      return { version, source, schema };
    }),
  );

  return {
    versions,
    internal: paths.includes(INTERNAL) ? await readInternal(root, versions) : undefined,
  };
};
