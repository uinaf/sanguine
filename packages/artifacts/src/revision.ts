import {
  array,
  check,
  type InferOutput,
  literal,
  minValue,
  nonEmpty,
  nullable,
  number,
  object,
  parse,
  pipe,
  readonly,
  regex,
  safeInteger,
  strictObject,
  string,
} from "valibot";

import { limits } from "./budget.ts";
import { type Bytes, digestForm, digestOf } from "./digest.ts";
import { isPath } from "./tree.ts";

const format = 1;

const Digest = pipe(string(), regex(digestForm, "not a digest"));
const StoredName = pipe(string(), regex(/^[0-9a-f]{32}$/u, "not the name of a stored file"));
const RevisionName = pipe(string(), regex(/^[1-9]\d*-[0-9a-f]{64}$/u, "not a revision"));
const Count = pipe(number(), safeInteger(), minValue(0));
const Word = pipe(string(), nonEmpty());

const StoredFile = strictObject({
  path: pipe(string(), check(isPath, "not a path")),
  name: StoredName,
  digest: Digest,
  size: Count,
});

const Entry = pipe(
  strictObject({
    format: literal(format),
    saveId: Word,
    request: Digest,
    base: nullable(RevisionName),
    author: Word,
    savedAt: Count,
    runtime: Word,
    start: string(),
    files: pipe(array(StoredFile), readonly()),
  }),
  check(
    ({ files }) => new Set(files.map(({ path }) => path)).size === files.length,
    "a path twice",
  ),
  check(({ start, files }) => files.some(({ path }) => path === start), "start is not a file"),
  readonly(),
);

export type Revision = Omit<InferOutput<typeof Entry>, "format">;

/** All that a caller chose in a save. */
export type Request = Pick<Revision, "base" | "runtime" | "start"> & {
  readonly artifact: string;
  readonly files: ReadonlyArray<Pick<Revision["files"][number], "path" | "digest" | "size">>;
};

const encode = (text: string): Bytes => new TextEncoder().encode(text);

/** The same for each resend of a save, in whatever order it lists its files (E3). */
export const digestRequest = ({
  artifact,
  base,
  runtime,
  start,
  files,
}: Request): Promise<string> =>
  digestOf(
    encode(
      JSON.stringify([
        ...[artifact, base, runtime, start],
        files
          .toSorted((one, other) => (one.path < other.path ? -1 : 1))
          .map(({ path, digest, size }) => [path, digest, size]),
      ]),
    ),
  );

/** Throws for a revision that `readRevision` would refuse. */
export function writeRevision(
  revision: Revision,
): { tag: "entry"; entry: Uint8Array } | { tag: "too_large"; size: number; most: number } {
  const entry = encode(JSON.stringify(parse(Entry, { format, ...revision })));

  return entry.length > limits.entryBytes
    ? { tag: "too_large", size: entry.length, most: limits.entryBytes }
    : { tag: "entry", entry };
}

/** Throws when the entry is damaged or has a format that this code does not know. */
export function readRevision(entry: Uint8Array): Revision {
  const text = new TextDecoder("utf-8", { fatal: true, ignoreBOM: true }).decode(entry);
  const stored: unknown = JSON.parse(text);
  const known = parse(object({ format: number() }), stored);

  if (known.format !== format) {
    throw new Error(`the entry has format ${known.format}, and this server knows only ${format}`);
  }

  const { format: _, ...revision } = parse(Entry, stored);

  return revision;
}

/** After a restore a position can hold another entry, so its name has the digest too. */
export const nameRevision = async (position: number, entry: Uint8Array): Promise<string> =>
  `${position}-${await digestOf(new Uint8Array(entry))}`;
