import { createHash, randomBytes } from "node:crypto";

import { number, object, parse, string } from "valibot";

import type { Tester } from "./access.ts";
import { profiles as limits } from "./limits.ts";
import type { ObjectState } from "./platform.ts";

export type Profile = { readonly writer: string; readonly expires: number };

const Row = object({ writer: string(), expires: number() });
const Count = object({ count: number() });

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

  function find(cookies: string | null, tester: Tester): Profile | undefined {
    const given = keyIn(cookies);

    const [row] =
      given.tag === "key"
        ? sql.exec(
            "SELECT writer, expires FROM profile WHERE digest = ? AND tester = ? AND expires > ?",
            ...[digest(given.key), tester.id, Date.now()],
          )
        : [];

    return row && parse(Row, row);
  }

  return {
    find,
    visit: async (cookies: string | null, tester: Tester): Promise<string | 403 | 429> => {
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
