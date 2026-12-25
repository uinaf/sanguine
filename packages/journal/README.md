# The journal

It stores what a canvas and its artifacts have saved. [The rules](../../docs/rules.md) say what each answer means, and [`src/journal.ts`](src/journal.ts) has the calls.

| Adapter                                    | For                            |
| ------------------------------------------ | ------------------------------ |
| `@sanguine.build/journal/sqlite`           | One server with a file         |
| `@sanguine.build/journal/postgres`         | A Postgres server of your own  |

## Postgres

```ts
import { Pool } from "pg";
import { openPostgresJournal } from "@sanguine.build/journal/postgres";

const journal = await openPostgresJournal(new Pool({ connectionString }), () => crypto.randomUUID());
```

- **Versions 15 to 19.** We follow the [support of the Postgres project](https://www.postgresql.org/support/versioning/): when it drops a version, we drop it too.
- **You bring `pg` and its pool.** The journal keeps its tables and functions in the schema `sanguine` and creates them when it opens, so its user must be allowed to create a schema.
- **It refuses a database that may lose a confirmed save:** one with `synchronous_commit = off` or `fsync = off`, and a copy of another database. Some hosts, [Neon](https://neon.com/docs/reference/compatibility) for example, turn `fsync` off because their own storage keeps the data. The journal cannot check that, so it refuses them too.
- **It needs the isolation level `read committed`,** which is what Postgres does when you change nothing.
- **A standby is not tested yet.** An old primary that still runs after a failover can confirm saves that the new one never gets. The host must prevent that.

## Test an adapter

Every adapter passes [the same suite](test/suite.ts). `pnpm run setup` downloads the newest and the oldest Postgres that we support, only for these tests. A test starts its own server with a Unix socket and without a port, and stops it at the end.
