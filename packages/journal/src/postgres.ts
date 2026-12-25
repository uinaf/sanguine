import {
  array,
  boolean,
  type GenericSchema,
  type InferOutput,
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
  unknown,
} from "valibot";

import { partBytes } from "./budget.ts";
import type { Answer, Batch, Elsewhere, Finding, Journal, Place, Reading } from "./journal.ts";
import { withNames } from "./names.ts";
import { Copies, copiesQuestion, riskOfCopies } from "./postgres-copies.ts";
import { schema } from "./postgres-schema.ts";

const programLimitExceeded = "54000";
const warningClass = "01";

const Whole = pipe(union([string(), number()]), transform(Number));

const Claimed = object({ history: string(), fence: Whole, head: Whole });

const Committed = object({ tag: picklist(["stored", "fenced", "conflict"]), value: Whole });

const Renewed = object({ held: boolean() });

const Where = object({
  history: nullable(string()),
  fence: nullable(Whole),
  earlier: nullable(array(string())),
});

const Part = object({
  ...Where.entries,
  head: nullable(Whole),
  start: nullable(Whole),
  positions: nullable(array(Whole)),
  entries: nullable(array(instance(Uint8Array))),
});

const Found = object({
  ...Where.entries,
  start: Whole,
  positions: array(nullable(Whole)),
  digests: array(nullable(instance(Uint8Array))),
});

const FromServer = object({ code: string(), severity: string() });

const TooLarge = object({ code: literal(programLimitExceeded) });

type Rows = { rows: ReadonlyArray<unknown> };

type Client = {
  query: (sql: string, values?: Array<unknown>) => Promise<Rows | Array<Rows>>;
  on: {
    (event: "error", heard: (error: Error) => void): void;
    (event: "notice", heard: (notice: { code?: string | undefined }) => void): void;
  };
  off: {
    (event: "error", heard: (error: Error) => void): void;
    (event: "notice", heard: (notice: { code?: string | undefined }) => void): void;
  };
  release: (isBroken: boolean) => void;
};

/** What the journal needs of a pool of `pg`, which the host brings. */
export type PostgresPool = {
  connect: () => Promise<Client>;
  on: (event: "error", heard: (error: Error) => void) => void;
};

type Heard = { tag: "row"; row: unknown } | { tag: "refused" | "unheard"; error: unknown };

const ignore = (): void => undefined;

const stillAnswers = (client: Client): Promise<boolean> =>
  client.query("SELECT 1").then(
    () => true,
    () => false,
  );

async function ask(pool: PostgresPool, sql: string, values: Array<unknown> = []): Promise<Heard> {
  let client: Client;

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
    const result = await client.query(sql, values);
    const row: unknown = [result].flat().at(-1)?.rows[0];

    giveBack(false);

    return warnings.length === 0 ? { tag: "row", row } : { tag: "unheard", error: warnings[0] };
  } catch (error) {
    const isRefused = is(FromServer, error) && (await stillAnswers(client));

    giveBack(!isRefused);

    return { tag: isRefused ? "refused" : "unheard", error };
  }
}

async function rowOf<Schema extends GenericSchema>(
  pool: PostgresPool,
  schema: Schema,
  ...question: [sql: string, values?: Array<unknown>]
): Promise<InferOutput<Schema>> {
  const heard = await ask(pool, ...question);

  if (heard.tag !== "row") {
    const { error } = heard;

    throw new Error(error instanceof Error ? error.message : "Postgres did not confirm it", {
      cause: error,
    });
  }

  return parse(schema, heard.row);
}

async function commit(pool: PostgresPool, batch: Batch): Promise<Answer> {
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

function elsewhere(
  from: Place,
  { history, fence, earlier }: InferOutput<typeof Where>,
): Elsewhere | undefined {
  if (history === null || fence === null) {
    throw new Error(`nobody has claimed the canvas "${from.canvas}"`);
  }

  if (history !== from.history) {
    return { tag: "restored", history, earlier: earlier ?? [] };
  }

  return from.fence === undefined || from.fence === fence
    ? undefined
    : { tag: "other_fence", fence };
}

async function read(pool: PostgresPool, from: Place, after: number): Promise<Reading> {
  const part = await rowOf(pool, Part, "SELECT * FROM sanguine.read($1, $2, $3, $4, $5, $6)", [
    ...[from.canvas, from.log, from.history, from.fence ?? null, after, partBytes],
  ]);

  const other = elsewhere(from, part);

  if (other !== undefined) {
    return other;
  }

  const head = part.head ?? 0;
  const start = part.start ?? 1;
  const positions = part.positions ?? [];
  const entries = part.entries ?? [];

  if (start > after + 1 && start <= head) {
    return { tag: "starts_at", position: start };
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

async function find(
  pool: PostgresPool,
  ...[from, ids]: Parameters<Journal["find"]>
): Promise<Finding> {
  const found = await rowOf(pool, Found, "SELECT * FROM sanguine.find($1, $2, $3, $4)", [
    ...[from.canvas, from.log],
    ids.map(({ madeAt }) => madeAt),
    ids.map(({ random }) => random),
  ]);

  const other = elsewhere(from, found);

  if (other !== undefined) {
    return other;
  }

  return {
    tag: "found",
    start: found.start,
    edits: found.positions.map((position, index) => {
      const digest = found.digests[index] ?? null;

      return position === null || digest === null ? undefined : { position, digest };
    }),
  };
}

/**
 * Creates what is missing in the schema `sanguine`. Refuses a database that may confirm before the
 * disk has the data (J6), and one that is a copy.
 *
 * `report` hears once when the settings of this database alone do not stop an old primary from
 * confirming saves (J11). The journal opens all the same, because the host may take care of that.
 */
export async function openPostgresJournal(
  pool: PostgresPool,
  newHistory: () => string,
  report: (problem: Error) => void,
): Promise<Journal> {
  pool.on("error", ignore);

  const { confirms, names, copies } = await rowOf(pool, Copies, copiesQuestion);
  const risk = riskOfCopies(confirms, names, copies);

  if (risk !== undefined) {
    report(new Error(risk));
  }

  await rowOf(pool, unknown(), schema);

  return withNames(newHistory, (named) => ({
    claim: (canvas) =>
      rowOf(pool, Claimed, "SELECT * FROM sanguine.claim($1, $2)", [canvas, named()]),
    commit: (batch) => commit(pool, batch),
    read: (from, after) => read(pool, from, after),
    find: (from, ids) => find(pool, from, ids),
    renew: async ({ canvas, history, fence }) => {
      const { held } = await rowOf(pool, Renewed, "SELECT sanguine.renew($1, $2, $3) AS held", [
        ...[canvas, history, fence],
      ]);

      return held ? "held" : "lost";
    },
  }));
}
