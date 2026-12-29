import { createHash, randomBytes, randomUUID } from "node:crypto";
import type { IncomingMessage } from "node:http";
import type { DatabaseSync } from "node:sqlite";
import { instance, number, parse, safeParse } from "valibot";
import { Writer, maxReports, maxReportsPerVisitor, profileSeconds } from "./limits.ts";

function digest(key: string) {
  return createHash("sha256").update(key).digest();
}

export function openProfiles(db: DatabaseSync, port: number, now: () => number) {
  const prefix = `sang665_${port}=`;
  db.exec(`CREATE TABLE IF NOT EXISTS visitor (
    digest BLOB PRIMARY KEY,
    writer TEXT NOT NULL UNIQUE,
    expires INTEGER NOT NULL
  ) STRICT;
  CREATE TABLE IF NOT EXISTS removal (
    writer TEXT PRIMARY KEY REFERENCES visitor(writer),
    request BLOB NOT NULL UNIQUE
  ) STRICT;
  CREATE TABLE IF NOT EXISTS emergency (
    id INTEGER PRIMARY KEY CHECK(id = 1),
    paused INTEGER NOT NULL CHECK(paused IN (0,1))
  ) STRICT;
  CREATE TABLE IF NOT EXISTS report (
    reporter TEXT NOT NULL REFERENCES visitor(writer),
    history TEXT NOT NULL,
    position INTEGER NOT NULL,
    stroke TEXT NOT NULL,
    author TEXT NOT NULL,
    UNIQUE(reporter, history, position, stroke)
  ) STRICT;
  CREATE TABLE IF NOT EXISTS hidden_replay (
    history TEXT NOT NULL,
    stroke TEXT NOT NULL,
    PRIMARY KEY(history, stroke)
  ) STRICT;
  INSERT OR IGNORE INTO emergency VALUES(1,0)`);

  if (!db.prepare("SELECT 1 FROM pragma_table_info('visitor') WHERE name = 'expires'").get()) {
    db.exec("ALTER TABLE visitor ADD COLUMN expires INTEGER NOT NULL DEFAULT 0");
  }

  const find = db.prepare("SELECT writer FROM visitor WHERE digest = ?");

  let editingPaused =
    db.prepare("SELECT paused FROM emergency WHERE id = 1").get()?.["paused"] !== 0;

  const fileReport = db.prepare(`INSERT INTO report (reporter, history, position, stroke, author)
    SELECT ?, ?, ?, ?, ? WHERE (SELECT count(*) FROM report) < ?
    AND (SELECT count(*) FROM report WHERE reporter = ?) < ?
    ON CONFLICT DO NOTHING`);

  const recorded = db.prepare(`SELECT 1 FROM report
    WHERE reporter = ? AND history = ? AND position = ? AND stroke = ?`);

  const add = db.prepare("INSERT INTO visitor (digest, writer, expires) VALUES (?, ?, ?)");
  const denied = db.prepare("SELECT request FROM removal WHERE writer = ?");
  const expires = db.prepare("SELECT expires FROM visitor WHERE writer = ?");

  const replace = db.prepare(
    "UPDATE visitor SET digest = ? WHERE writer = ? AND digest = ? AND expires > ? AND NOT EXISTS (SELECT 1 FROM removal WHERE writer = ?)",
  );

  const end = db.prepare(`INSERT INTO removal (writer, request)
    SELECT writer, ? FROM visitor WHERE writer = ? ON CONFLICT(writer) DO NOTHING`);

  function credentials(request: IncomingMessage) {
    return (
      request.headers.cookie
        ?.split(";")
        .map((item) => item.trim())
        .filter((item) => item.startsWith(prefix)) ?? []
    );
  }

  function credential(request: IncomingMessage) {
    const matches = credentials(request);
    const key = matches.length === 1 ? matches[0]?.slice(prefix.length) : undefined;

    if (!key || !/^[a-f0-9]{64}$/u.test(key)) {
      return;
    }

    return digest(key);
  }

  function identify(request: IncomingMessage) {
    const hash = credential(request);
    const writer = safeParse(Writer, hash && find.get(hash)?.["writer"]);

    return writer.success ? writer.output : undefined;
  }

  function remaining(writer: string) {
    return parse(number(), expires.get(writer)?.["expires"]) - now();
  }

  function allows(writer: string) {
    return remaining(writer) > 0 && !denied.get(writer);
  }

  const cookie = (key: string, seconds: number) =>
    `${prefix}${key}; Path=/; HttpOnly; SameSite=Lax; Max-Age=${seconds}`;

  return {
    hideFromReplay(history: string, stroke: string) {
      const reported = db.prepare("SELECT 1 FROM report WHERE history = ? AND stroke = ?");

      if (!reported.get(history, stroke)) {
        return false;
      }

      db.prepare("INSERT OR IGNORE INTO hidden_replay VALUES (?, ?)").run(history, stroke);

      return true;
    },
    hiddenInReplay(history: string) {
      return new Set(
        db
          .prepare("SELECT stroke FROM hidden_replay WHERE history = ?")
          .all(history)
          .map((row) => row["stroke"]),
      );
    },
    report(reporter: string, history: string, position: number, stroke: string, author: string) {
      fileReport.run(
        reporter,
        history,
        position,
        stroke,
        author,
        maxReports,
        reporter,
        maxReportsPerVisitor,
      );

      return Boolean(recorded.get(reporter, history, position, stroke));
    },
    reports: () =>
      db
        .prepare("SELECT reporter, history, position, stroke, author FROM report ORDER BY rowid")
        .all(),
    paused: () => editingPaused,
    pause: (paused: boolean) => {
      db.prepare("UPDATE emergency SET paused = ? WHERE id = 1").run(Number(paused));
      editingPaused = paused;
    },
    hasCookie: (request: IncomingMessage) => credentials(request).length > 0,
    allows,
    remaining,
    visitor(request: IncomingMessage) {
      const id = identify(request);

      return id && allows(id) ? id : undefined;
    },
    create() {
      const key = randomBytes(32).toString("hex");
      add.run(digest(key), `Visitor-${randomUUID().slice(0, 8)}`, now() + profileSeconds * 1000);

      return cookie(key, profileSeconds);
    },
    rotate(request: IncomingMessage) {
      const hash = credential(request);
      const writer = identify(request);

      if (!hash || !writer) {
        return;
      }

      const seconds = Math.floor(remaining(writer) / 1000);
      const key = randomBytes(32).toString("hex");

      if (seconds > 0 && replace.run(digest(key), writer, hash, now(), writer).changes === 1) {
        return { writer, cookie: cookie(key, seconds) };
      }
    },
    remove(writer: string) {
      end.run(randomBytes(16), parse(Writer, writer));

      return parse(instance(Uint8Array), denied.get(writer)?.["request"]);
    },
  };
}
