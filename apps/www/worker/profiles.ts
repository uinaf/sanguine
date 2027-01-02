import { createHash, randomBytes } from "node:crypto";

import {
  array,
  instance,
  nullable,
  number,
  object,
  parse,
  picklist,
  pipe,
  string,
  transform,
} from "valibot";

import { profiles as limits } from "./limits.ts";
import type { ObjectState } from "./platform.ts";

export type Profile = { readonly writer: string; readonly expires: number };

const Row = object({
  ...{ writer: string(), expires: number() },
  state: picklist(["welcome", "ending", "removed"]),
  requestId: nullable(
    pipe(
      instance(ArrayBuffer),
      transform((bytes) => new Uint8Array(bytes)),
    ),
  ),
});

export type Person = {
  readonly writer: string;
  readonly seen: number;
  readonly isHere: boolean;
  readonly state: "welcome" | "ending" | "removed";
};

const name = "__Host-sanguine-profile";

const digest = (key: string) => createHash("sha256").update(key).digest();

const cookieOf = (key: string) =>
  `${name}=${key}; Path=/; Secure; HttpOnly; SameSite=Lax; Max-Age=${limits.seconds}`;

function keyIn(header: string | null): string | undefined {
  const found = (header ?? "")
    .split(";")
    .map((each) => each.trim())
    .filter((each) => each.startsWith(`${name}=`))
    .map((each) => each.slice(name.length + 1));

  const [key = ""] = found;

  return found.length === 1 && /^[a-f0-9]{64}$/u.test(key) ? key : undefined;
}

const end = () => Date.now() + limits.seconds * 1000;

/** One for each browser. The database has only the digest of its cookie. */
export function openProfiles({ sql, sync }: Pick<ObjectState["storage"], "sql" | "sync">) {
  sql.exec(`CREATE TABLE IF NOT EXISTS visitor (
    digest BLOB PRIMARY KEY, writer TEXT NOT NULL UNIQUE, expires INTEGER NOT NULL,
    state TEXT NOT NULL DEFAULT 'welcome', requestId BLOB
  ) STRICT`);
  sql.exec("CREATE INDEX IF NOT EXISTS visitor_by_end ON visitor (expires)");

  const rows = (where: string, ...values: ReadonlyArray<string | number | Uint8Array>) =>
    parse(array(Row), [
      ...sql.exec(`SELECT writer, expires, state, requestId FROM visitor ${where}`, ...values),
    ]);

  const named = (writer: string) => rows("WHERE writer = ?", writer)[0];

  function known(cookies: string | null) {
    const key = keyIn(cookies);

    return key === undefined
      ? undefined
      : rows("WHERE digest = ? AND expires > ?", digest(key), Date.now())[0];
  }

  return {
    removed(cookies: string | null) {
      const found = known(cookies);

      return found !== undefined && found.state !== "welcome";
    },
    find: (cookies: string | null): Profile | undefined => {
      const found = known(cookies);

      return found?.state === "welcome" ? found : undefined;
    },
    mayEnter: (writer: string): boolean => named(writer)?.state === "welcome",
    visit: async (cookies: string | null): Promise<string | 410> => {
      const found = known(cookies);

      if (found !== undefined && found.state !== "welcome") {
        return 410;
      }

      const key = (found && keyIn(cookies)) ?? randomBytes(32).toString("hex");
      const writer = found?.writer ?? `Visitor-${randomBytes(4).toString("hex")}`;

      sql.exec("DELETE FROM visitor WHERE expires <= ?", Date.now());
      sql.exec(
        `INSERT INTO visitor (digest, writer, expires) VALUES (?, ?, ?)
         ON CONFLICT (digest) DO UPDATE SET expires = excluded.expires`,
        ...[digest(key), writer, end()],
      );
      await sync();

      return cookieOf(key);
    },
    people: (here: ReadonlyArray<string>): ReadonlyArray<Person> =>
      rows(
        `WHERE writer IN (SELECT value FROM json_each(?)) OR writer IN
         (SELECT writer FROM visitor ORDER BY expires DESC LIMIT ?)
         ORDER BY expires DESC`,
        ...[JSON.stringify(here), limits.listed],
      ).map(({ writer, expires, state }) => ({
        ...{ writer, state, seen: expires - limits.seconds * 1000 },
        isHere: here.includes(writer),
      })),
    remove: async (writer: string): Promise<Uint8Array | undefined> => {
      sql.exec(
        `UPDATE visitor SET state = 'ending', requestId = randomblob(16)
         WHERE writer = ? AND state = 'welcome'`,
        writer,
      );
      await sync();

      return named(writer)?.requestId ?? undefined;
    },
    stored: async (writer: string): Promise<void> => {
      sql.exec("UPDATE visitor SET state = 'removed' WHERE writer = ?", writer);
      await sync();
    },
    restore: async (writer: string): Promise<boolean> => {
      if (named(writer)?.state === "ending") {
        return false;
      }

      sql.exec("UPDATE visitor SET state = 'welcome', requestId = NULL WHERE writer = ?", writer);
      await sync();

      return true;
    },
  };
}
