import { createHash, randomBytes, randomUUID } from "node:crypto";
import type { IncomingMessage } from "node:http";
import type { DatabaseSync } from "node:sqlite";
import { instance, parse, safeParse } from "valibot";
import { Writer, profileSeconds } from "./limits.ts";

function digest(key: string) {
  return createHash("sha256").update(key).digest();
}

export function openProfiles(db: DatabaseSync, port: number) {
  const prefix = `sang665_${port}=`;
  db.exec(`CREATE TABLE IF NOT EXISTS visitor (
    digest BLOB PRIMARY KEY,
    writer TEXT NOT NULL UNIQUE
  ) STRICT;
  CREATE TABLE IF NOT EXISTS removal (
    writer TEXT PRIMARY KEY REFERENCES visitor(writer),
    request BLOB NOT NULL UNIQUE
  ) STRICT`);
  const find = db.prepare("SELECT writer FROM visitor WHERE digest = ?");
  const add = db.prepare("INSERT INTO visitor (digest, writer) VALUES (?, ?)");
  const denied = db.prepare("SELECT request FROM removal WHERE writer = ?");

  const end = db.prepare(`INSERT INTO removal (writer, request)
    SELECT writer, ? FROM visitor WHERE writer = ? ON CONFLICT(writer) DO NOTHING`);

  function identify(request: IncomingMessage) {
    const matches = request.headers.cookie
      ?.split(";")
      .map((item) => item.trim())
      .filter((item) => item.startsWith(prefix));

    const key = matches?.length === 1 ? matches[0]?.slice(prefix.length) : undefined;

    if (!key || !/^[a-f0-9]{64}$/u.test(key)) {
      return;
    }

    const writer = safeParse(Writer, find.get(digest(key))?.["writer"]);

    return writer.success ? writer.output : undefined;
  }

  function allows(writer: string) {
    return !denied.get(writer);
  }

  return {
    identify,
    allows,
    visitor(request: IncomingMessage) {
      const id = identify(request);

      return id && allows(id) ? id : undefined;
    },
    create() {
      const key = randomBytes(32).toString("hex");
      add.run(digest(key), `Visitor-${randomUUID().slice(0, 8)}`);

      return `${prefix}${key}; Path=/; HttpOnly; SameSite=Strict; Max-Age=${profileSeconds}`;
    },
    remove(writer: string) {
      end.run(randomBytes(16), parse(Writer, writer));

      return parse(instance(Uint8Array), denied.get(writer)?.["request"]);
    },
  };
}
