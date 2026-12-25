import type { Pool, PoolClient, QueryResult } from "pg";
import {
  array,
  boolean,
  instance,
  is,
  literal,
  nullable,
  number,
  object,
  parse,
  picklist,
  pipe,
  string,
  transform,
  union,
} from "valibot";

import { partBytes } from "./budget.ts";
import type { Answer, Batch, Elsewhere, Finding, Journal, Place, Reading } from "./journal.ts";
import { schema } from "./postgres-schema.ts";

const programLimitExceeded = "54000";
const warningClass = "01";

const Whole = pipe(union([string(), number()]), transform(Number));

const Claimed = object({ history: string(), fence: Whole, head: Whole });

const Committed = object({ tag: picklist(["stored", "fenced", "conflict"]), value: Whole });

const Renewed = object({ held: boolean() });

const Where = object({ history: nullable(string()), fence: nullable(Whole) });

const Part = object({
  head: Whole,
  first: nullable(Whole),
  positions: array(Whole),
  entries: array(instance(Uint8Array)),
});

const Found = object({
  positions: array(nullable(Whole)),
  digests: array(nullable(instance(Uint8Array))),
});

const FromServer = object({ code: string(), severity: string() });

const TooLarge = object({ code: literal(programLimitExceeded) });

/**
 * `refused` proves that nothing was stored. After `unheard`, the database may have stored it, or may
 * still do so.
 */
type Heard = { tag: "row"; row: unknown } | { tag: "refused" | "unheard"; error: unknown };

const ignore = (): void => undefined;

/** An error of the statement leaves the connection open. An error that ends it proves nothing. */
async function wasRolledBack(client: PoolClient, error: unknown): Promise<boolean> {
  if (!is(FromServer, error)) {
    return false;
  }

  return client.query("SELECT 1").then(
    () => true,
    () => false,
  );
}

async function ask(pool: Pool, sql: string, values: Array<unknown> = []): Promise<Heard> {
  let client: PoolClient;

  try {
    client = await pool.connect();
  } catch (error) {
    return { tag: "refused", error };
  }

  const warnings: Array<unknown> = [];

  const warn = (notice: { code?: string | undefined }): void => {
    if (notice.code?.startsWith(warningClass) === true) {
      warnings.push(notice);
    }
  };

  client.on("error", ignore);
  client.on("notice", warn);

  const giveBack = (isBroken: boolean): void => {
    client.off("notice", warn);
    client.release(isBroken);
    client.off("error", ignore);
  };

  try {
    const result: QueryResult | Array<QueryResult> = await client.query(sql, values);
    const row: unknown = [result].flat().at(-1)?.rows[0];

    giveBack(false);

    return warnings.length === 0
      ? { tag: "row", row }
      : { tag: "unheard", error: warnings[0] };
  } catch (error) {
    const isRefused = await wasRolledBack(client, error);

    giveBack(!isRefused);

    return { tag: isRefused ? "refused" : "unheard", error };
  }
}

async function rowOf(pool: Pool, sql: string, values: Array<unknown> = []): Promise<unknown> {
  const heard = await ask(pool, sql, values);

  if (heard.tag !== "row") {
    throw new Error("Postgres did not answer", { cause: heard.error });
  }

  return heard.row;
}

async function commit(pool: Pool, batch: Batch): Promise<Answer> {
  const edits = batch.edits ?? [];

  const heard = await ask(
    pool,
    "SELECT * FROM sanguine.commit($1, $2, $3, $4, $5, $6, $7, $8, $9, $10, $11)",
    [
      ...[batch.canvas, batch.log, batch.history, batch.fence, batch.expectedHead, batch.batchId],
      batch.entries,
      edits.map(({ madeAt }) => madeAt),
      edits.map(({ random }) => random),
      edits.map(({ position }) => position),
      edits.map(({ digest }) => digest),
    ],
  );

  switch (heard.tag) {
    case "row": {
      const { tag, value } = parse(Committed, heard.row);

      return tag === "fenced" ? { tag, fence: value } : { tag, head: value };
    }
    case "refused":
      return { tag: "failed", reason: is(TooLarge, heard.error) ? "too_large" : "unavailable" };
    case "unheard":
      return { tag: "unknown" };
  }
}

function elsewhere(from: Place, row: unknown): Elsewhere | undefined {
  const { history, fence } = parse(Where, row);

  if (history === null || fence === null) {
    throw new Error(`nobody has claimed the canvas "${from.canvas}"`);
  }

  if (history !== from.history) {
    return { tag: "restored", history };
  }

  return from.fence === undefined || from.fence === fence
    ? undefined
    : { tag: "other_fence", fence };
}

async function read(pool: Pool, from: Place, after: number): Promise<Reading> {
  const row = await rowOf(pool, "SELECT * FROM sanguine.read($1, $2, $3, $4, $5, $6)", [
    ...[from.canvas, from.log, from.history, from.fence ?? null, after, partBytes],
  ]);

  const other = elsewhere(from, row);

  if (other !== undefined) {
    return other;
  }

  const { head, first, positions, entries } = parse(Part, row);

  if (first !== null && first > after + 1 && first <= head) {
    return { tag: "starts_at", position: first };
  }

  const wrong = positions.findIndex(
    (position, index) => position !== after + index + 1 || position > head,
  );

  if (wrong !== -1) {
    throw new Error(
      `the log "${from.log}" of "${from.canvas}" has a gap after position ${after + wrong}`,
    );
  }

  if (entries.length === 0 && after < head) {
    throw new Error(
      `the log "${from.log}" of "${from.canvas}" ends at ${after}, and its head is ${head}`,
    );
  }

  return {
    ...{ tag: "entries", head },
    entries: entries.map((entry, index) => ({ position: after + index + 1, entry })),
  };
}

async function find(pool: Pool, ...[from, ids]: Parameters<Journal["find"]>): Promise<Finding> {
  const row = await rowOf(pool, "SELECT * FROM sanguine.find($1, $2, $3, $4)", [
    ...[from.canvas, from.log],
    ids.map(({ madeAt }) => madeAt),
    ids.map(({ random }) => random),
  ]);

  const other = elsewhere(from, row);

  if (other !== undefined) {
    return other;
  }

  const { positions, digests } = parse(Found, row);

  return {
    tag: "found",
    edits: positions.map((position, index) => {
      const digest = digests[index] ?? null;

      return position === null || digest === null ? undefined : { position, digest };
    }),
  };
}

/**
 * Creates what is missing in the schema `sanguine`. Refuses a database that may confirm before the
 * disk has the data (J6), and one that is a copy.
 */
export async function openPostgresJournal(pool: Pool, newHistory: () => string): Promise<Journal> {
  pool.on("error", ignore);
  await rowOf(pool, schema);
  await rowOf(pool, "SELECT sanguine.require_safe()");

  return {
    claim: async (canvas) =>
      parse(Claimed, await rowOf(pool, "SELECT * FROM sanguine.claim($1, $2)", [canvas, newHistory()])),
    commit: (batch) => commit(pool, batch),
    read: (from, after) => read(pool, from, after),
    find: (from, ids) => find(pool, from, ids),
    renew: async ({ canvas, history, fence }) => {
      const row = await rowOf(pool, "SELECT sanguine.renew($1, $2, $3) AS held", [
        ...[canvas, history, fence],
      ]);

      return parse(Renewed, row).held ? "held" : "lost";
    },
  };
}
