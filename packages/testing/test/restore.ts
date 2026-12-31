import { join } from "node:path";
import { DatabaseSync } from "node:sqlite";

import { array, number, object, parse, string } from "valibot";

import type { App } from "../src/testing.ts";

const Earlier = array(object({ history: string(), backTo: number() }));

export async function restoreCanvas(app: App, history: string, backTo: number): Promise<void> {
  await app.kill();

  const database = new DatabaseSync(join(app.folder, ".sanguine", "canvas.db"));

  try {
    database.exec("PRAGMA busy_timeout = 5000");

    const canvas = parse(
      object({ history: string(), earlier: string() }),
      database.prepare("SELECT history, earlier FROM canvas WHERE id = ?").get("plan"),
    );

    const earlier = parse(Earlier, JSON.parse(canvas.earlier));

    earlier.push({ history: canvas.history, backTo });

    database.exec("BEGIN IMMEDIATE");

    try {
      database
        .prepare("UPDATE canvas SET history = ?, earlier = ? WHERE id = ?")
        .run(history, JSON.stringify(earlier), "plan");
      database
        .prepare("DELETE FROM entry WHERE canvas = ? AND log = '' AND position > ?")
        .run("plan", backTo);
      database
        .prepare("DELETE FROM edit WHERE canvas = ? AND log = '' AND position > ?")
        .run("plan", backTo);
      database
        .prepare("UPDATE log SET head = ?, batch = ? WHERE canvas = ? AND log = ''")
        .run(backTo, `restore:${history}`, "plan");
      database.exec("COMMIT");
    } catch (error) {
      database.exec("ROLLBACK");
      throw error;
    }
  } finally {
    database.close();
  }

  await app.start();
}
