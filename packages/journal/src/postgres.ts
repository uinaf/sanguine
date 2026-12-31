import {
  array,
  boolean,
  type InferOutput,
  instance,
  literal,
  nullable,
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
  Finding,
  Journal,
  Known,
  Place,
  Reading,
  Snapshots,
} from "./journal.ts";
import { checkSnapshotNames, withClientNames, withNames } from "./names.ts";
import {
  ask,
  elsewhere,
  ignore,
  type PostgresPool,
  rowOf,
  type Way,
  Where,
  Whole,
} from "./postgres-ask.ts";
import { riskOfCopies, Settings, settingsQuestion } from "./postgres-copies.ts";
import { pageQuestion } from "./postgres-page.ts";
import { schema } from "./postgres-schema.ts";
import { openSnapshots } from "./postgres-snapshots.ts";
import { missingTimes } from "./postgres-times.ts";
import { writesOf } from "./postgres-turns.ts";
import type { Storage } from "./storage.ts";

const Claimed = pipe(
  object({
    ...{ history: string(), fence: Whole, head: Whole },
    ...{ earlier: array(string()), back_to: array(Whole), was_free: boolean() },
  }),
  transform(({ earlier, back_to: positions, was_free: wasFree, ...claim }) => ({
    ...{ ...claim, wasFree },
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
      return { tag: "failed", reason: heard.reason };
    case "unheard":
      return { tag: "unknown" };
  }
}

async function read(way: Way, from: Place, after: number): Promise<Reading> {
  const part = await rowOf(way, Part, pageQuestion, [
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

export type { PostgresPool } from "./postgres-ask.ts";

/**
 * Creates what is missing in the schema `sanguine`. Refuses a database that may confirm before the
 * disk has the data (J6), and one that is a copy.
 *
 * Every server has to open it with the same user, because only the owner of the functions may write
 * them again.
 *
 * `report` hears once when the settings of this database alone do not stop an old primary from
 * confirming saves (J11). The journal opens all the same, because the host may take care of that.
 * It also hears once of each time of the pool that has no limit or a late one: see `missingTimes`.
 *
 * A pool that says nothing of `connectionTimeoutMillis` gets 10 seconds. A number of the host stays,
 * also 0, which means no limit.
 *
 * Refuses a pool with one connection, because a write keeps it while it waits for a standby.
 */
export async function openPostgresJournal(
  pool: PostgresPool,
  newHistory: () => string,
  report: (problem: Error) => void,
): Promise<ClaimingJournal & Snapshots> {
  if (pool.options?.max === 1) {
    throw new Error(
      "The pool has max: 1. A save that waits for a standby would hold the only connection, and nobody could read. Set it to 2 or more",
    );
  }

  if (pool.options !== undefined) {
    pool.options.connectionTimeoutMillis ??= patience.answerMs;
  }

  pool.on("error", ignore);

  const reads = { pool };
  const writes = { pool, turns: writesOf(pool) };
  const settings = await rowOf(reads, Settings, settingsQuestion);

  await rowOf(writes, unknown(), schema);

  const risk = riskOfCopies(settings.confirms, settings.names, settings.copies);

  for (const problem of [
    risk ?? [],
    missingTimes(pool.options?.connectionTimeoutMillis, settings.statement_ms),
  ].flat()) {
    report(new Error(problem));
  }

  const journal = withNames(newHistory, (named) => ({
    commit: (batch) => commit(writes, batch),
    read: (from, after) => read(from.fence === undefined ? writes : reads, from, after),
    find: (from, ids) => find(from.fence === undefined ? writes : reads, from, ids),
    renew: async ({ canvas, history, fence }) => {
      const { held } = await rowOf(writes, Renewed, "SELECT sanguine.renew($1, $2, $3) AS held", [
        ...[canvas, history, fence],
      ]);

      return held ? "held" : "lost";
    },
    claim: async (canvas, address, attempt, why) => {
      const own = why?.tag === "again" ? why.owner : undefined;

      const asked = await rowOf(
        writes,
        Asked,
        "SELECT * FROM sanguine.claim($1, $2, $3, $4, $5, $6, $7)",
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
    giveBack: async ({ canvas, history, fence }, isFree) => {
      await rowOf(writes, unknown(), "SELECT sanguine.give_back($1, $2, $3, $4)", [
        ...[canvas, history, fence, isFree],
      ]);
    },
  }));

  return { ...journal, ...checkSnapshotNames(openSnapshots(reads, writes)) };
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

/** Keeps canvases in the Postgres of this pool. Whoever made the pool ends it, after the server. */
export const postgres = (pool: PostgresPool): Storage => ({
  name: "Postgres",
  open: async ({ newHistory, report }) => ({
    journal: await openPostgresJournal(pool, newHistory, report),
    clients: openPostgresClients(pool),
  }),
});
