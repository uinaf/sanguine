import { readdir, readFile } from "node:fs/promises";
import { join } from "node:path";
import { readSchema, type Schema } from "./model.ts";
import { SchemaError, tokensOf } from "./tokens.ts";

const LIMITS = "limits.proto";
const VERSION = /^v[1-9][0-9]*$/u;

/** Every file that a protocol needs, as paths in proto/ and in its frozen copy. */
export const filesOf = (version: string): ReadonlyArray<string> => [
  LIMITS,
  `${version}/sanguine.proto`,
];

export const isVersion = (name: string): boolean => VERSION.test(name);

export const versionsIn = async (root: string): Promise<ReadonlyArray<string>> =>
  (await readdir(join(root, "proto"))).filter(isVersion).toSorted();

/** Comes before every other look at the files, so that all readers cut them in the same way. */
export const checkSigns = async (root: string): Promise<void> => {
  for (const path of await readdir(join(root, "proto"), { recursive: true })) {
    if (path.endsWith(".proto")) {
      const source = await readFile(join(root, "proto", path), "utf8");

      try {
        tokensOf(source);
      } catch (error) {
        throw new SchemaError(`proto/${path}: ${String(error)}`, { cause: error });
      }
    }
  }
};

export interface Protocol {
  readonly version: string;
  readonly source: string;
  readonly schema: Schema;
}

export const readProtocols = async (root: string): Promise<ReadonlyArray<Protocol>> => {
  const versions = await versionsIn(root);
  const known = new Set([LIMITS, ...versions.flatMap(filesOf)]);

  for (const path of await readdir(join(root, "proto"), { recursive: true })) {
    if (path.endsWith(".proto") && !path.startsWith("frozen/") && !known.has(path)) {
      throw new SchemaError(
        `proto/${path}: a protocol is one file, sanguine.proto in the folder of its version`,
      );
    }
  }

  return Promise.all(
    versions.map(async (version) => {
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
};
