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

import { partBytes, patience } from "./budget.ts";
import type {
  Answer,
  Batch,
  ClaimingJournal,
  ClientIds,
  Elsewhere,
  Finding,
  Journal,
  Known,
  Place,
  Reading,
} from "./journal.ts";
import { withClientNames, withNames } from "./names.ts";
import { riskOfCopies, Settings, settingsQuestion } from "./postgres-copies.ts";
import { schema } from "./postgres-schema.ts";
import { missingTimes } from "./postgres-times.ts";
import { type Turns, writesOf } from "./postgres-turns.ts";

const warningClass = "01";

const Whole = pipe(union([string(), number()]), transform(Number));

const Claimed = pipe(
  object({
    ...{ history: string(), fence: Whole, head: Whole },
    ...{ earlier: array(string()), back_to: array(Whole) },
  }),
  transform(({ earlier, back_to: positions, ...claim }) => ({
    ...claim,
    earlier: earlier.map((history, index) => ({ history, backTo: positions[index] ?? 0 })),
  })),
);

const Asked = union([
  pipe(
    object({ tag: literal("held"), address: string(), attempt: string(), left_ms: Whole }),
    transform(({ left_ms: leftMs, ...held }) => ({ ...held, leftMs })),
  ),
  Claimed,
]);

const Extended = object({ answers: array(picklist(["held", "lost", "busy"])) });

const Places = object({
  positions: array(nullable(Whole)),
  digests: array(nullable(instance(Uint8Array))),
});

const Committed = union([
  object({ tag: picklist(["stored", "fenced", "conflict"]), value: Whole }),
  object({ tag: literal("known"), ...Places.entries }),
]);

const Renewed = object({ held: boolean() });

const Looked = object({ known: boolean() });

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
  ...{ head: Whole, start: Whole },
  ...Places.entries,
});

const FromServer = object({ code: string(), severity: string() });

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
  /**
   * The journal tells the host when it forgot a time, and keeps the last of `max` connections for
   * reads. A pool of another kind may leave this out.
   */
  options?: { connectionTimeoutMillis?: number | undefined; max?: number | undefined };
};

type Way = { pool: PostgresPool; turns?: Turns };

type Heard = { tag: "row"; row: unknown } | { tag: "refused" | "unheard"; error: unknown };

const ignore = (): void => undefined;

async function answerOf(client: Client, ...question: Parameters<Client["query"]>) {
  const { promise: tooLate, reject } = Promise.withResolvers<never>();

  const timer = setTimeout(() => {
    reject(new Error("Postgres did not answer in time"));
  }, patience.answerMs);

  try {
    return await Promise.race([client.query(...question), tooLate]);
  } finally {
    clearTimeout(timer);
  }
}

const stillAnswers = (client: Client): Promise<boolean> =>
  answerOf(client, "SELECT 1").then(
    () => true,
    () => false,
  );

async function connect({ pool, turns }: Way): Promise<[client: Client, leave: () => void]> {
  const leave = turns === undefined ? ignore : await turns();

  try {
    return [await pool.connect(), leave];
  } catch (error) {
    leave();
    throw error;
  }
}

async function ask(way: Way, sql: string, values: Array<unknown> = []): Promise<Heard> {
  let client: Client;
  let leave: () => void;

  try {
    [client, leave] = await connect(way);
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
    leave();
  };

  try {
    const result = await answerOf(client, sql, values);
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
  way: Way,
  schema: Schema,
  ...question: [sql: string, values?: Array<unknown>]
): Promise<InferOutput<Schema>> {
  const heard = await ask(way, ...question);

  if (heard.tag !== "row") {
    const { error } = heard;

    throw new Error(error instanceof Error ? error.message : "Postgres did not confirm it", {
      cause: error,
    });
  }

  return parse(schema, heard.row);
}

const placesOf = ({ positions, digests }: InferOutput<typeof Places>): Array<Known | undefined> =>
  positions.map((position, index) => {
    const digest = digests[index] ?? null;

    return position === null || digest === null ? undefined : { position, digest };
  });

async function commit(way: Way, batch: Batch): Promise<Answer> {
  const edits = batch.edits ?? [];

  const heard = await ask(
    way,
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
      const answer = parse(Committed, heard.row);

      switch (answer.tag) {
        case "known":
          return { tag: "known", edits: placesOf(answer) };
        case "fenced":
          return { tag: "fenced", fence: answer.value };
        default:
          return { tag: answer.tag, head: answer.value };
      }
    }

    case "refused":
      return { tag: "failed", reason: "unavailable" };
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

async function read(way: Way, from: Place, after: number): Promise<Reading> {
  const part = await rowOf(way, Part, "SELECT * FROM sanguine.read($1, $2, $3, $4, $5, $6)", [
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

async function find(way: Way, ...[from, ids]: Parameters<Journal["find"]>): Promise<Finding> {
  const found = await rowOf(way, Found, "SELECT * FROM sanguine.find($1, $2, $3, $4, $5)", [
    ...[from.canvas, from.log, from.fence ?? null],
    ids.map(({ madeAt }) => madeAt),
    ids.map(({ random }) => random),
  ]);

  const other = elsewhere(from, found);

  if (other !== undefined) {
    return other;
  }

  const { head, start } = found;

  return { tag: "found", head, start, edits: placesOf(found) };
}

/**
 * Creates what is missing in the schema `sanguine`. Refuses a database that may confirm before the
 * disk has the data (J6), and one that is a copy.
 *
 * Every server has to open it with the same user, because only the owner of the functions may write
 * them again.
 *
 * `report` hears once when the settings of this database alone do not stop an old primary from
 * confirming saves (J11). The journal opens all the same, because the host may take care of that.
 * It also hears once of each time that the pool has to have and does not: see `missingTimes`.
 *
 * Refuses a pool with one connection, because a write keeps it while it waits for a standby.
 */
export async function openPostgresJournal(
  pool: PostgresPool,
  newHistory: () => string,
  report: (problem: Error) => void,
): Promise<ClaimingJournal> {
  if (pool.options?.max === 1) {
    throw new Error(
      "The pool has max: 1. A save that waits for a standby would hold the only connection, and nobody could read. Set it to 2 or more",
    );
  }

  pool.on("error", ignore);

  const reads = { pool };
  const writes = { pool, turns: writesOf(pool) };
  const settings = await rowOf(reads, Settings, settingsQuestion);

  await rowOf(writes, unknown(), schema);

  const risk = riskOfCopies(settings.confirms, settings.names, settings.copies);

  const connectMs = pool.options && (pool.options.connectionTimeoutMillis ?? 0);

  for (const problem of [risk ?? [], missingTimes(connectMs, settings.statement_ms)].flat()) {
    report(new Error(problem));
  }

  return withNames(newHistory, (named) => ({
    claim: (canvas) =>
      rowOf(writes, Claimed, "SELECT * FROM sanguine.claim($1, $2)", [canvas, named()]),
    commit: (batch) => commit(writes, batch),
    read: (from, after) => read(from.fence === undefined ? writes : reads, from, after),
    find: (from, ids) => find(from.fence === undefined ? writes : reads, from, ids),
    renew: async ({ canvas, history, fence }) => {
      const { held } = await rowOf(writes, Renewed, "SELECT sanguine.renew($1, $2, $3) AS held", [
        ...[canvas, history, fence],
      ]);

      return held ? "held" : "lost";
    },
    claimFor: async (canvas, address, attempt, why) => {
      const own = why?.tag === "again" ? why.owner : undefined;

      const asked = await rowOf(
        writes,
        Asked,
        "SELECT * FROM sanguine.claim_for($1, $2, $3, $4, $5, $6, $7)",
        [
          ...[canvas, named(), address, attempt, why?.tag ?? null],
          ...[own?.history ?? null, own?.fence ?? null],
        ],
      );

      return "leftMs" in asked ? asked : { tag: "claimed", ...asked };
    },
    extend: async (owners) => {
      const { answers } = await rowOf(
        writes,
        Extended,
        "SELECT sanguine.extend($1, $2, $3) AS answers",
        [
          owners.map(({ canvas }) => canvas),
          owners.map(({ history }) => history),
          owners.map(({ fence }) => fence),
        ],
      );

      return answers;
    },
    giveBack: async ({ canvas, history, fence }) => {
      await rowOf(writes, unknown(), "SELECT sanguine.give_back($1, $2, $3)", [
        ...[canvas, history, fence],
      ]);
    },
  }));
}

/** The client ids in the database of a journal that is open. */
export const openPostgresClients = (pool: PostgresPool): ClientIds =>
  withClientNames({
    remember: async (...given) => {
      await rowOf(
        { pool, turns: writesOf(pool) },
        unknown(),
        "SELECT sanguine.remember_client($1, $2, $3, $4)",
        given,
      );
    },
    knows: async (...asked) => {
      const { known } = await rowOf(
        { pool },
        Looked,
        "SELECT sanguine.knows_client($1, $2, $3, $4) AS known",
        asked,
      );

      return known;
    },
  });
