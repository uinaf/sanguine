# The journal

It stores what a canvas and its artifacts have saved. [The rules](../../docs/rules.md) say what each answer means, and [`src/journal.ts`](src/journal.ts) has the calls.

| Adapter                            | For                            |
| ---------------------------------- | ------------------------------ |
| `@sanguine.build/journal/sqlite`   | One server with a file         |
| `@sanguine.build/journal/postgres` | A Postgres server of your own  |
| `@sanguine.build/journal/object`   | A Durable Object of Cloudflare |

All of them also keep snapshots of a canvas. A room takes them and opens a canvas from the newest one. A page still reads the whole log ([#41](https://github.com/uinaf/sanguine/issues/41)).

## SQLite

```ts
import { DatabaseSync } from "node:sqlite";
import { openSqliteJournal } from "@sanguine.build/journal/sqlite";

const database = new DatabaseSync("canvas.db");

database.exec(`
  PRAGMA locking_mode = EXCLUSIVE;
  PRAGMA synchronous = FULL;
  PRAGMA fullfsync = ON;
  PRAGMA journal_mode = WAL;
`);

const journal = openSqliteJournal(database, () => crypto.randomUUID());
```

- **Set `locking_mode = EXCLUSIVE` first, before anything touches the file.** Without it, SQLite in WAL mode keeps a second file, `canvas.db-shm`, in shared memory. After a crash on a full disk it cannot make that file again. On Linux with `ext4` the whole process then dies with SIGBUS, and on a Mac the file does not open. With `EXCLUSIVE` there is no such file. The journal does not check this.
- **The price:** no other program can open the file while the server runs, also not a backup tool. `packages/server` does the same.

## A full disk

`commit` and the steps of a snapshot then answer with the reason `full`, and the room sends the same batch again. Nothing that was saved is lost. **A quota is not a full disk for SQLite:** where a user may not write more although the disk has space, it reports another error, and the reason is `unavailable`.

| Journal        | Its answer                                                                                                                                                                                                                                                           |
| -------------- | -------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- |
| SQLite         | Mostly `unknown`, because it writes when it commits. `failed` when it notices before                                                                                                                                                                                 |
| Postgres       | `failed`, when the disk of its tables is full. Small saves, claims and reads can still work then. When the disk of its own log (`pg_wal`) is full, [Postgres stops](https://www.postgresql.org/docs/current/continuous-archiving.html), and the answer has no reason |
| Durable Object | `failed`, and it stops before the object is full: see [below](#durable-object)                                                                                                                                                                                       |

**Tell the operator once:** `openSpace` from `@sanguine.build/journal/full` watches a journal. It calls `began` at the first save without space, and `ended` when saving goes on, however often a room tries. A claim that finds no space throws an error instead, and so does a new client id: ask `isFull` about each error of a room, and give it to `hearFull`. `look` asks how much is left and calls `low.tell` once. `openSqliteJournal` and `openSqliteClients` take `{ freeBytes }`, a function that says how much the disk of the file has left, and then keep 32 MiB of it for claims, new pages and a Stop. `/inside` is for our own packages: it holds the numbers of the reserve.

Every other call that finds no space throws an error, `claim` too. Then a canvas that is not open yet does not open before there is space.

## Postgres

```ts
import { Pool } from "pg";
import { openPostgresJournal } from "@sanguine.build/journal/postgres";

const journal = await openPostgresJournal(
  new Pool({ connectionString, connectionTimeoutMillis: 5000, statement_timeout: 8000 }),
  () => crypto.randomUUID(),
  (problem) => console.error(problem),
);
```

**The journal sets one time on your pool:** when it says nothing of `connectionTimeoutMillis`, it gets 10 seconds, also for your own use of it. A connection that never opens then gives its place back. A number of yours stays. With 0, which means no limit, the journal warns you.

- **Versions 15 to 19.** We follow the [support of the Postgres project](https://www.postgresql.org/support/versioning/): when it drops a version, we drop it too.
- **`openPostgresClients(pool)` and `openSqliteClients(database)` keep the client ids** beside the journal, each with the person or the agent that got it. Open the journal first, because it creates the tables. The room needs both.
- **You bring `pg` and its pool.** The journal keeps its tables and functions in the schema `sanguine` and creates them when it opens, so its user must be allowed to create a schema. Open it with the same user on every server, because Postgres lets only the owner of a function write it again.
- **Set `statement_timeout` of the pool below 10 seconds,** because Postgres has no limit when you leave it out. The journal reports it when it opens. A connection can lose its network and hear nothing of it.
  - The journal closes a connection that has not answered for 10 seconds, and nobody knows then if the save is stored. So the room sends it again.
  - Without `statement_timeout`, or with 10 seconds or more, a question that the journal has given up can still wait for a lock, and it keeps a connection of the server.
- **It refuses a database that may lose a confirmed save:** one with `synchronous_commit = off` or `fsync = off`, and a copy of another database. Some hosts, [Neon](https://neon.com/docs/reference/compatibility) for example, turn `fsync` off because their own storage keeps the data. The journal cannot check that, so it refuses them too.
- **Its tables have a version.** A server that needs another version refuses the database when it opens, and changes nothing. There is no way yet to move a database on ([#244](https://github.com/uinaf/sanguine/issues/244)). The tables also say which older servers they still take. So during a later move, a server of the release before can start again beside the new ones, and leaves the functions as they are.
- **It needs the isolation level `read committed`,** which is what Postgres does when you change nothing.

### With a standby

After a failover, the old primary may still run. It must not be able to confirm a save alone, because the new one never gets that save. The journal cannot check this. It reads the settings when it opens, and reports once if they alone do not prevent it.

- **This keeps the promise:** `synchronous_standby_names = 'ANY 2 (a, b)'` with the two standbys `a` and `b`. After one of them became the primary, the old one waits for it for ever.
- **This alone does not:** `synchronous_standby_names = 'ANY 1 (a, b)'`. The standby that still follows the old primary confirms for it. In [our test of it](test/postgres-failover.test.ts), the old primary then says `stored` to a new save that the new primary never gets. Use it only with a tool that stops the old primary first.

In the first way, every standby in the list has to confirm, and no other standby may become the primary. The price is that no save is confirmed while one of them is away.

`ANY 1` is enough when a failover tool makes two things sure: it promotes only a standby that has every confirmed save, and it stops the old primary first. Patroni 5.0 does the first with [`synchronous_mode: quorum`](https://patroni.readthedocs.io/en/latest/replication_modes.html#quorum-commit-mode). It also stops the old primary. When Patroni itself crashes, only [a watchdog](https://patroni.readthedocs.io/en/latest/watchdog.html) does, and the mode `required` makes sure that there is one. The journal sees none of this, so it reports there too. It also reports a copy that follows and is not in the list, because it cannot know that this one never becomes the primary. A failover by hand can skip both.

**While a standby is away, a save waits for it, and nothing in your pool ends that:** neither `statement_timeout` nor a closed connection. Until then nobody can read the save, and nobody can write to that canvas. Each such save keeps a connection of the server. So when 10 writes have waited for more than a second, Postgres refuses every other write of the journal, and the room tries again. Reads go on. When the standby is back, all of them end by themselves.

**When your pool has a `max`, writes never take its last connection,** so the server that owns a canvas can always read it. A pool that does not say its `max` keeps no connection for reads. With one, `max: 2` means one write at a time, and the journal refuses `max: 1` when it opens. **Leave `max` at the 10 of `pg` or above for real work.** Each write that hangs keeps a connection, and `extend` needs one too. So when `max - 1` canvases hang at once, the server loses the claims of all others after 5 seconds. A write that gets no connection within `connectionTimeoutMillis` fails, and the room tries again.

**A server that only follows a canvas waits for the standby too.** `read` waits when there is something new, and `find` and `listSnapshots` wait each time. Otherwise it could show an entry that a failover loses. So while a standby is away that has to confirm, such a server gets nothing new. Such a read counts as a write in the two limits above: it is one of the 10 that wait, and it needs a connection that writes may use. No save is lost by this, because a save would wait for the same standby.

**Do not end such a save with `pg_cancel_backend` or `pg_terminate_backend`.** Postgres then keeps it on the primary alone and shows it to everybody, and a failover loses it. A restart of Postgres does the same. The journal still calls nothing saved before a standby has it, because every claim and every repeated save waits for one. With `synchronous_commit = local` nothing waits, so none of this holds. The journal reports that when it opens.

**With a standby, use at least Postgres 15.13, 16.9 or 17.5.** An older one [can confirm a write without its standby](https://www.postgresql.org/docs/release/17.5/) shortly after a start.

## Durable Object

```ts
import { openObjectClients, openObjectJournal } from "@sanguine.build/journal/object";

const journal = openObjectJournal(ctx.storage, () => crypto.randomUUID());
const clients = openObjectClients(ctx.storage);
```

**No server of ours uses it yet** ([#72](https://github.com/uinaf/sanguine/issues/72)).

- **The class of the object needs SQLite:** name it in `new_sqlite_classes`. The tables in it are for the journal alone.
- **It says `stored` only after `storage.sync()`,** so the disk has the batch.
- **It stops before the object is full,** because `workerd` starts a full object again at each save, and everybody loses the connection. The default limit is 1 GB, as on the Free plan. On a paid plan [an object has 10 GB](https://developers.cloudflare.com/durable-objects/platform/limits/): give both functions `10_000_000_000` as their last value. Too high a number switches this protection off.
  - **What stops:** entries and parts of a snapshot, a hundredth before the limit, and at least 8 MiB. New client ids go on until half of that is left, so that pages can still open. After that, only a page that was here before comes in. With usual names that takes tens of thousands of new pages.
  - **What goes on:** reads, claims, `renew`, everything that deletes, and the first batch of a claim for a Stop or a removal, until a quarter is left. Any other batch waits, also one with a Stop in it, because the journal cannot read an entry. Nothing gets worse while that Stop waits: no edit of the agent is saved either.
  - **What it counts:** `databaseSize`, without free pages, and the bytes of the entries. So deleting makes space at once. SQLite needs more than these bytes: about 2.4 times for small edits, and in our worst case 2.8 MB more for one save. The reserve covers that.
- **`renew` writes a small value and waits for the disk,** because only a write proves that this instance is still the object. When another one has taken its place, it says `lost`. Every other question asks the platform with `storage.get` first, and throws an error when that fails. That can answer from memory, so an old object may still give old answers. **Show nobody anything from a question before `renew` has said `held`,** and ask it again once per claim lifetime (O6).

## Test an adapter

Every adapter passes [the same suite](../testing/README.md#test-a-journal), and yours can too. `pnpm run setup` downloads the newest and the oldest Postgres that we support, and `workerd`, the server that runs Durable Objects, only for these tests. A test starts its own server and stops it at the end. Only programs on the same computer can reach it.

The lab runs on Postgres too: `SANGUINE_POSTGRES=postgres://USER:PASSWORD@HOST/DATABASE pnpm lab`. It keeps its canvases there and writes no `lab.db`.

## A journal of your own

**A journal that has not passed `testJournal` is the largest danger to the work of the people who use your app.** It can lose what a page has shown as saved, and nobody notices. So run [the suite](https://github.com/uinaf/sanguine/blob/main/packages/testing/README.md#test-a-journal) first, with `secondProcess`, `time` and `restore`. What it cannot show is for you to prove: that a confirmed save has reached the disk.

```ts
import type { Storage } from "@sanguine.build/journal/storage";
import { startLocalServer } from "@sanguine.build/server";

const storage: Storage = {
  name: "My database",
  open: async ({ newHistory, report }) => {
    const database = await connect();

    return {
      journal: openMyJournal(database, newHistory, report),
      clients: openMyClients(database),
      close: () => database.close(),
    };
  },
};

await startLocalServer({ canvases: [Plan], storage });
```

**Every call of your journal and of your list of client ids must end,** with an answer or an error, also when the database is silent. The room stops waiting after a while and asks again. It cannot end the old call, so what that call holds stays taken, such as a connection of your pool. Our own journal for Postgres gives up a question after 10 seconds and closes its connection.

- **The server does not start when a call is missing,** and names it. It cannot see if a call does the right thing.
- **`name` is what the server prints** beside "Saved in".
- **`close` runs last,** after every canvas is given back.
- **`isAlone: true` says that no other server can open the same store,** for example because yours has locked its file. Leave it out when you are not sure.
