import { complain } from "@sanguine.build/server/inside";
import pg from "pg";

const connectionString = process.env["DATABASE_URL"];

if (!connectionString) {
  complain(
    "DATABASE_URL is not set. Name your database, for example: DATABASE_URL=postgres://localhost/plan npm run postgres",
  );
  process.exit(1);
}

export const pool = new pg.Pool({
  connectionString,
  connectionTimeoutMillis: 5000,
  statement_timeout: 8000,
});
