import pg from "pg";
import { object, parse, string } from "valibot";

import { openPostgresJournal } from "../src/postgres.ts";
import { poolTimes } from "./budget.ts";
import { serve } from "./serve.ts";

const At = object({
  ...{ host: string(), user: string(), database: string() },
  application_name: string(),
});

const pool = new pg.Pool({ ...poolTimes, ...parse(At, JSON.parse(process.argv[2] ?? "")), max: 1 });

const journal = await openPostgresJournal(
  pool,
  () => "a history that nobody asked for",
  (problem) => {
    throw problem;
  },
);

serve(journal);
