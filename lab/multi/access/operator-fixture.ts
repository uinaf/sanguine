import worker, { Canvas as DrawingObject } from "./worker.ts";
import type { EndAccess, EndResult } from "@sanguine.build/room";
import { Drawing } from "../../page/stroke.ts";
import { safeParse, pipe, string, uuid } from "valibot";
import { StrokeId } from "../limits.ts";
import { pendingReports } from "./reports.ts";

export { Checker } from "./worker.ts";

export class Canvas extends DrawingObject {
  protected override async finishRemoval(removal: EndAccess): Promise<EndResult> {
    if ((await this.storage.get("interrupt")) === "once") {
      await this.storage.put("interrupt", "done");
      await this.storage.sync();

      return { tag: "not_yet" };
    }

    return super.finishRemoval(removal);
  }

  override async fetch(request: Request) {
    if (request.method === "POST" && request.url === "https://profiles.invalid/audit") {
      return Response.json(
        [
          ...this.storage.sql.exec(
            "SELECT decision,action,actor,target,at FROM moderation ORDER BY rowid",
          ),
        ],
        {
          headers: { "Cache-Control": "no-store" },
        },
      );
    }

    if (request.method === "POST" && request.url === "https://profiles.invalid/reports") {
      return Response.json([...this.storage.sql.exec(pendingReports)], {
        headers: { "Cache-Control": "no-store" },
      });
    }

    const action = new URL(request.url).pathname.slice(1);

    if (
      request.method === "POST" &&
      new URL(request.url).origin === "https://profiles.invalid" &&
      ["pause", "resume", "remove-ink"].includes(action)
    ) {
      const target = action === "remove-ink" ? (request.headers.get("X-Canvas-Stroke") ?? "") : "";
      const decision = safeParse(pipe(string(), uuid()), request.headers.get("X-Decision"));

      if (!decision.success || (action === "remove-ink" && !safeParse(StrokeId, target).success)) {
        return new Response(null, { status: 400 });
      }

      const { sql } = this.storage;

      const [previous] = sql.exec(
        "SELECT action,target FROM moderation WHERE decision=?",
        decision.output,
      );

      if (previous) {
        await this.storage.sync();

        return new Response(null, {
          status: previous["action"] === action && previous["target"] === target ? 204 : 409,
        });
      }

      if (action === "remove-ink") {
        const [reported] = sql.exec("SELECT 1 FROM report WHERE stroke=? LIMIT 1", target);

        if (!reported) {
          return new Response(null, { status: 409 });
        }
      }

      this.storage.transactionSync(() => {
        sql.exec(
          "INSERT INTO moderation VALUES (?,?,'owner',?,?)",
          decision.output,
          action,
          target,
          Date.now(),
        );

        if (action === "remove-ink") {
          sql.exec("INSERT OR IGNORE INTO removed_ink VALUES (?)", target);
        }
      });

      if (action !== "remove-ink") {
        this.paused = action === "pause";
      }

      this.generation++;

      for (const disconnect of this.connections.keys()) {
        disconnect();
      }

      await this.rooms.reopen(Drawing.name);
      await this.storage.sync();

      return new Response(null, { status: 204 });
    }

    if (
      request.url === "https://profiles.invalid/remove" &&
      request.headers.get("X-Interrupt") === "once"
    ) {
      await this.storage.put("interrupt", "once");
    }

    return super.fetch(request);
  }
}

type Fixture = Parameters<typeof worker.fetch>[1] & { TEST_OPERATOR: string };

export default {
  async fetch(request: Request, env: Fixture) {
    const url = new URL(request.url);

    if (
      ![
        "/test/remove",
        "/test/remove-ink",
        "/test/reports",
        "/test/pause",
        "/test/resume",
        "/test/audit",
      ].includes(url.pathname)
    ) {
      return worker.fetch(request, env);
    }

    if (
      url.hostname !== "localhost" ||
      request.method !== "POST" ||
      !env.TEST_OPERATOR ||
      request.headers.get("X-Test-Operator") !== env.TEST_OPERATOR
    ) {
      return new Response(null, { status: 403 });
    }

    return env.CANVAS.getByName(Drawing.name).fetch(
      new Request(`https://profiles.invalid${url.pathname.slice(5)}`, {
        method: "POST",
        headers: {
          "X-Writer": request.headers.get("X-Writer") ?? "",
          "X-Canvas-Stroke": request.headers.get("X-Canvas-Stroke") ?? "",
          "X-Decision": request.headers.get("X-Decision") ?? "",
          "X-Interrupt": request.headers.get("X-Interrupt") ?? "",
        },
      }),
    );
  },
};
