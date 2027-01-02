import { createHash, randomBytes } from "node:crypto";

import { array, instance, nullable, number, object, parse, pipe, string, transform } from "valibot";

import { profiles as limits } from "./limits.ts";
import type { ObjectState } from "./platform.ts";

export type Profile = { readonly writer: string; readonly expires: number };

const Row = object({ writer: string(), expires: number() });

const Known = array(
  object({
    ...{ writer: string(), tester: string(), expires: number() },
    isStored: nullable(number()),
  }),
);

const Testers = array(object({ tester: string() }));

const Endings = array(
  object({
    writer: string(),
    requestId: pipe(
      instance(ArrayBuffer),
      transform((bytes) => new Uint8Array(bytes)),
    ),
  }),
);

/** Each browser is a person. Those of one account from when the page needed a sign-in stay together. */
export type Person = {
  readonly writers: readonly [string, ...Array<string>];
  readonly seen: number;
  readonly isOwner: boolean;
  /** `ending`: nobody lets them in, and the drawing has not stored it yet. */
  readonly state: "welcome" | "ending" | "removed";
};

const name = "__Host-sanguine-profile";

const digest = (key: string) => createHash("sha256").update(key).digest();

const cookieOf = (key: string) =>
  `${name}=${key}; Path=/; Secure; HttpOnly; SameSite=Lax; Max-Age=${limits.seconds}`;

function keyIn(header: string | null) {
  const found = (header ?? "")
    .split(";")
    .map((each) => each.trim())
    .filter((each) => each.startsWith(`${name}=`))
    .map((each) => each.slice(name.length + 1));

  const [key = ""] = found;

  if (found.length === 0) {
    return { tag: "none" } as const;
  }

  return found.length === 1 && /^[a-f0-9]{64}$/u.test(key)
    ? ({ tag: "key", key } as const)
    : ({ tag: "wrong" } as const);
}

const end = () => Date.now() + limits.seconds * 1000;

/**
 * One for each browser. The database has only the digest of its cookie. `tester` is the account from when
 * the page needed a sign-in, and for a newer profile its own writer.
 */
export function openProfiles({ sql, sync }: Bound) {
  sql.exec(`CREATE TABLE IF NOT EXISTS profile (
    digest BLOB PRIMARY KEY, writer TEXT NOT NULL UNIQUE,
    tester TEXT NOT NULL, expires INTEGER NOT NULL
  ) STRICT`);
  sql.exec(`CREATE TABLE IF NOT EXISTS removal (
    writer TEXT PRIMARY KEY, tester TEXT NOT NULL, requestId BLOB NOT NULL,
    isStored INTEGER NOT NULL
  ) STRICT`);
  sql.exec("CREATE INDEX IF NOT EXISTS profile_by_end ON profile (expires)");

  const isRemoved = (tester: string): boolean =>
    [...sql.exec("SELECT 1 FROM removal WHERE tester = ? LIMIT 1", tester)].length > 0;

  const testerOf = (writer: string): string | undefined =>
    parse(Testers, [...sql.exec("SELECT tester FROM profile WHERE writer = ?", writer)])[0]?.tester;

  function people(owner: string): ReadonlyArray<Person> {
    const rows = sql.exec(
      `SELECT profile.writer, profile.tester, expires, isStored FROM profile
       LEFT JOIN removal ON removal.writer = profile.writer
       WHERE expires > ? OR isStored IS NOT NULL ORDER BY expires DESC`,
      Date.now(),
    );

    const byTester = Map.groupBy(parse(Known, [...rows]), ({ tester }) => tester);

    return [...byTester].flatMap(([tester, all]) => {
      const [first, ...others] = all;

      if (first === undefined) {
        return [];
      }

      const isEnding = all.some(({ isStored }) => isStored === 0);
      const isOut = all.some(({ isStored }) => isStored !== null);

      return [
        {
          writers: [first.writer, ...others.map(({ writer }) => writer)],
          seen: first.expires - limits.seconds * 1000,
          isOwner: tester === owner,
          state: isEnding ? "ending" : isOut ? "removed" : "welcome",
        },
      ];
    });
  }

  async function remove(writer: string, owner: string) {
    const tester = testerOf(writer);

    if (tester === undefined || tester === owner) {
      return undefined;
    }

    sql.exec(
      `INSERT INTO removal (writer, tester, requestId, isStored)
       SELECT writer, tester, randomblob(16), 0 FROM profile
       WHERE tester = ? AND (expires > ? OR writer = ?)
       ON CONFLICT DO NOTHING`,
      ...[tester, Date.now(), writer],
    );
    await sync();

    return parse(Endings, [
      ...sql.exec(
        "SELECT writer, requestId FROM removal WHERE tester = ? AND isStored = 0",
        tester,
      ),
    ]);
  }

  const Found = object({ ...Row.entries, tester: string() });

  function read(cookies: string | null) {
    const given = keyIn(cookies);

    const [row] =
      given.tag === "key"
        ? sql.exec(
            "SELECT writer, expires, tester FROM profile WHERE digest = ? AND expires > ?",
            ...[digest(given.key), Date.now()],
          )
        : [];

    return given.tag === "key" && row ? { key: given.key, ...parse(Found, row) } : undefined;
  }

  function find(cookies: string | null): Profile | undefined {
    const found = read(cookies);

    return found === undefined || isRemoved(found.tester) ? undefined : found;
  }

  return {
    ...{ find, people, remove },
    mayEnter: (writer: string): boolean => {
      const tester = testerOf(writer);

      return tester !== undefined && !isRemoved(tester);
    },
    stored: async (writer: string): Promise<void> => {
      sql.exec("UPDATE removal SET isStored = 1 WHERE writer = ?", writer);
      await sync();
    },
    restore: async (writer: string): Promise<boolean> => {
      const tester = testerOf(writer) ?? "";
      const open = sql.exec("SELECT 1 FROM removal WHERE tester = ? AND isStored = 0", tester);

      if ([...open].length > 0) {
        return false;
      }

      sql.exec("DELETE FROM removal WHERE tester = ?", tester);
      await sync();

      return true;
    },
    visit: async (cookies: string | null): Promise<string | 410> => {
      const found = read(cookies);

      if (found !== undefined) {
        if (isRemoved(found.tester)) {
          return 410;
        }

        sql.exec("UPDATE profile SET expires = ? WHERE digest = ?", end(), digest(found.key));
        await sync();

        return cookieOf(found.key);
      }

      const key = randomBytes(32).toString("hex");
      const writer = `Visitor-${randomBytes(4).toString("hex")}`;

      sql.exec(
        `DELETE FROM profile WHERE expires <= ?
         AND writer NOT IN (SELECT writer FROM removal)`,
        Date.now(),
      );
      sql.exec(
        "INSERT INTO profile (digest, writer, tester, expires) VALUES (?, ?, ?, ?)",
        ...[digest(key), writer, writer, end()],
      );
      await sync();

      return cookieOf(key);
    },
  };
}

type Bound = Pick<ObjectState["storage"], "sql" | "sync">;
