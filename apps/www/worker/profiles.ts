import { createHash, randomBytes } from "node:crypto";

import { array, instance, nullable, number, object, parse, pipe, string, transform } from "valibot";

import type { Tester } from "./access.ts";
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

const Count = object({ count: number() });

/** Everybody is one tester, however many browsers they have. */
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

/** One browser of one tester. The database has only the digest of its cookie. */
export function openProfiles({ sql, sync }: Bound) {
  sql.exec(`CREATE TABLE IF NOT EXISTS profile (
    digest BLOB PRIMARY KEY, writer TEXT NOT NULL UNIQUE,
    tester TEXT NOT NULL, expires INTEGER NOT NULL
  ) STRICT`);
  sql.exec(`CREATE TABLE IF NOT EXISTS removal (
    writer TEXT PRIMARY KEY, tester TEXT NOT NULL, requestId BLOB NOT NULL,
    isStored INTEGER NOT NULL
  ) STRICT`);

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

  function find(cookies: string | null, tester: Tester): Profile | undefined {
    const given = keyIn(cookies);

    const [row] =
      given.tag === "key" && !isRemoved(tester.id)
        ? sql.exec(
            "SELECT writer, expires FROM profile WHERE digest = ? AND tester = ? AND expires > ?",
            ...[digest(given.key), tester.id, Date.now()],
          )
        : [];

    return row && parse(Row, row);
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
    visit: async (cookies: string | null, tester: Tester): Promise<string | 403 | 410 | 429> => {
      if (isRemoved(tester.id)) {
        return 410;
      }

      const given = keyIn(cookies);

      if (given.tag === "key" && find(cookies, tester) !== undefined) {
        sql.exec("UPDATE profile SET expires = ? WHERE digest = ?", end(), digest(given.key));
        await sync();

        return cookieOf(given.key);
      }

      if (given.tag !== "none") {
        return 403;
      }

      const [row] = sql.exec(
        "SELECT count(*) AS count FROM profile WHERE tester = ? AND expires > ?",
        ...[tester.id, Date.now()],
      );

      if (parse(Count, row).count >= limits.each) {
        return 429;
      }

      const next = randomBytes(32).toString("hex");

      sql.exec(
        "INSERT INTO profile (digest, writer, tester, expires) VALUES (?, ?, ?, ?)",
        ...[digest(next), `Visitor-${randomBytes(4).toString("hex")}`, tester.id, end()],
      );
      await sync();

      return cookieOf(next);
    },
  };
}

type Bound = Pick<ObjectState["storage"], "sql" | "sync">;
