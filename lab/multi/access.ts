import { randomBytes, randomUUID } from "node:crypto";
import type { IncomingMessage } from "node:http";
import type { DatabaseSync } from "node:sqlite";
import { instance, number, parse, safeParse, string } from "valibot";
import { Writer, maxReports, maxReportsPerVisitor, profileSeconds } from "./limits.ts";

import { profileCookie } from "./access/cookie.ts";

export function removedInk(db: DatabaseSync) {
  db.exec(`CREATE TABLE IF NOT EXISTS removed_ink (
    stroke TEXT PRIMARY KEY, history TEXT NOT NULL
  ) STRICT`);
  const removed = db.prepare("SELECT stroke FROM removed_ink");

  return () => new Set(removed.all().map((row) => parse(string(), row["stroke"])));
}

export function openProfiles(db: DatabaseSync, port: number, now: () => number) {
  removedInk(db);
  const cookies = profileCookie(port);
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
    resolved INTEGER NOT NULL DEFAULT 0 CHECK(resolved IN (0,1)),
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

  if (!db.prepare("SELECT 1 FROM pragma_table_info('report') WHERE name = 'resolved'").get()) {
    db.exec(
      "ALTER TABLE report ADD COLUMN resolved INTEGER NOT NULL DEFAULT 0 CHECK(resolved IN (0,1))",
    );
  }

  db.exec("CREATE INDEX IF NOT EXISTS pending_reports ON report(resolved, reporter)");

  const find = db.prepare("SELECT writer FROM visitor WHERE digest = ?");

  let editingPaused =
    db.prepare("SELECT paused FROM emergency WHERE id = 1").get()?.["paused"] !== 0;

  const fileReport = db.prepare(`INSERT INTO report (reporter, history, position, stroke, author)
    SELECT ?, ?, ?, ?, ? WHERE (SELECT count(*) FROM report WHERE resolved=0) < ?
    AND (SELECT count(*) FROM report WHERE reporter = ? AND resolved=0) < ?
    ON CONFLICT DO NOTHING`);

  const recorded = db.prepare(`SELECT 1 FROM report
    WHERE reporter = ? AND history = ? AND position = ? AND stroke = ?`);

  const add = db.prepare("INSERT INTO visitor (digest, writer, expires) VALUES (?, ?, ?)");
  const denied = db.prepare("SELECT request FROM removal WHERE writer = ?");
  const expires = db.prepare("SELECT expires FROM visitor WHERE writer = ?");

  const renew = db.prepare(`UPDATE visitor SET expires=max(expires,?)
    WHERE digest=? AND expires>? AND writer NOT IN (SELECT writer FROM removal)`);

  const replace = db.prepare(
    "UPDATE visitor SET digest = ? WHERE writer = ? AND digest = ? AND expires > ? AND NOT EXISTS (SELECT 1 FROM removal WHERE writer = ?)",
  );

  const end = db.prepare(`INSERT INTO removal (writer, request)
    SELECT writer, ? FROM visitor WHERE writer = ? ON CONFLICT(writer) DO NOTHING`);

  function credential(request: IncomingMessage) {
    const value = cookies.read(request.headers.cookie);

    return value.status === "present" ? value.hash : undefined;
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

  return {
    removeInk(history: string, stroke: string) {
      const reported = db.prepare("SELECT 1 FROM report WHERE history = ? AND stroke = ?");

      if (!reported.get(history, stroke)) {
        return false;
      }

      db.prepare("INSERT OR IGNORE INTO removed_ink VALUES (?, ?)").run(stroke, history);

      return true;
    },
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
          .prepare(
            "SELECT stroke FROM hidden_replay WHERE history = ? UNION SELECT stroke FROM removed_ink",
          )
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
    resolveReport: (reporter: string, history: string, position: number, stroke: string) => {
      const resolve = db.prepare(`UPDATE report SET resolved=1
        WHERE reporter=? AND history=? AND position=? AND stroke=? AND resolved=0`);

      return resolve.run(reporter, history, position, stroke).changes === 1;
    },
    reports: () =>
      db
        .prepare(
          "SELECT reporter, history, position, stroke, author FROM report WHERE resolved=0 ORDER BY rowid",
        )
        .all(),
    paused: () => editingPaused,
    pause: (paused: boolean) => {
      db.prepare("UPDATE emergency SET paused = ? WHERE id = 1").run(Number(paused));
      editingPaused = paused;
    },
    hasCookie: (request: IncomingMessage) =>
      cookies.read(request.headers.cookie).status !== "absent",
    allows,
    remaining,
    visitor(request: IncomingMessage) {
      const id = identify(request);

      return id && allows(id) ? id : undefined;
    },
    create() {
      const { hash, cookie } = cookies.issue();
      add.run(hash, `Visitor-${randomUUID().slice(0, 8)}`, now() + profileSeconds * 1000);

      return cookie;
    },
    renew(request: IncomingMessage) {
      const value = cookies.read(request.headers.cookie);
      const at = now();

      if (
        value.status === "present" &&
        renew.run(at + profileSeconds * 1000, value.hash, at).changes === 1
      ) {
        return value.renew();
      }
    },
    rotate(request: IncomingMessage) {
      const hash = credential(request);
      const writer = identify(request);

      if (!hash || !writer) {
        return;
      }

      const seconds = Math.floor(remaining(writer) / 1000);
      const next = cookies.issue(seconds);

      if (seconds > 0 && replace.run(next.hash, writer, hash, now(), writer).changes === 1) {
        return { writer, cookie: next.cookie };
      }
    },
    remove(writer: string) {
      end.run(randomBytes(16), parse(Writer, writer));

      return parse(instance(Uint8Array), denied.get(writer)?.["request"]);
    },
  };
}
