import type { AnyAgent, Pool, ServerOptions } from "./server.ts";

/** Gives the server a Postgres instead of its file. Whoever made the pool also ends it. */
export const onPostgres = <const Agents extends ReadonlyArray<AnyAgent>>(
  options: ServerOptions<Agents>,
  postgres: Pool,
): ServerOptions<Agents> => Object.assign({ postgres }, options);
