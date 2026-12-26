import {
  array,
  type GenericSchema,
  type InferOutput,
  is,
  literal,
  nullable,
  number,
  object,
  parse,
  pipe,
  string,
  transform,
  union,
} from "valibot";

import { patience } from "./budget.ts";
import type { Elsewhere, SnapshotPlace } from "./journal.ts";
import type { Turns } from "./postgres-turns.ts";

const warningClass = "01";

/** `pg` gives a bigint as text. */
export const Whole = pipe(union([string(), number()]), transform(Number));

export const Where = object({
  history: nullable(string()),
  fence: nullable(Whole),
  earlier: nullable(array(string())),
});

const FromServer = object({ code: string(), severity: string() });
const NoSpace = object({ code: literal("53100") });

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
   * The journal sets `connectionTimeoutMillis` when it is `undefined`, and keeps the last of `max` connections for
   * reads. A pool of another kind may leave this out.
   */
  options?: { connectionTimeoutMillis?: number | undefined; max?: number | undefined };
};

/** Where a question goes. One that may wait for a standby has to wait for its turn. */
export type Way = { pool: PostgresPool; turns?: Turns };

type Heard =
  | { tag: "row"; row: unknown }
  | { tag: "refused"; reason: "full" | "unavailable"; error: unknown }
  | { tag: "unheard"; error: unknown };

export const ignore = (): void => undefined;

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

export async function ask(way: Way, sql: string, values: Array<unknown> = []): Promise<Heard> {
  let client: Client;
  let leave: () => void;

  try {
    [client, leave] = await connect(way);
  } catch (error) {
    return { tag: "refused", reason: "unavailable", error };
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

    return isRefused
      ? { tag: "refused", reason: is(NoSpace, error) ? "full" : "unavailable", error }
      : { tag: "unheard", error };
  }
}

export async function rowOf<Schema extends GenericSchema>(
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

/** The checks of J4: the history id first, and the fence second. */
export function elsewhere(
  from: SnapshotPlace,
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
