import { DatabaseSync } from "node:sqlite";

import { instance, null_, number, parse, pipe, record, string, transform, union } from "valibot";

import type { ObjectState } from "../worker/platform.ts";

const Blob = pipe(
  instance(Uint8Array),
  transform((bytes) => new Uint8Array(bytes).buffer),
);

const Row = record(string(), union([string(), number(), null_(), Blob]));

/** The storage of an object of Cloudflare, in memory. */
export function openStorage() {
  const db = new DatabaseSync(":memory:");

  const storage: ObjectState["storage"] = {
    sql: {
      databaseSize: 0,
      exec: (query, ...values) =>
        db
          .prepare(query)
          .all(...values)
          .map((row) => parse(Row, row)),
    },
    sync: async () => {},
  };

  return { db, storage };
}
