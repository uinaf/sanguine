import worker, { Canvas as DrawingObject } from "./worker.ts";
import type { EndAccess, EndResult } from "@sanguine.build/room";
import { Drawing } from "../../page/stroke.ts";
import { safeParse } from "valibot";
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
    if (request.method === "POST" && request.url === "https://profiles.invalid/reports") {
      return Response.json([...this.storage.sql.exec(pendingReports)], {
        headers: { "Cache-Control": "no-store" },
      });
    }

    if (request.method === "POST" && request.url === "https://profiles.invalid/remove-ink") {
      const stroke = safeParse(StrokeId, request.headers.get("X-Canvas-Stroke"));

      if (!stroke.success) {
        return new Response(null, { status: 400 });
      }

      const [reported] = this.storage.sql.exec(
        "SELECT 1 FROM report WHERE stroke=? LIMIT 1",
        stroke.output,
      );

      if (!reported) {
        return new Response(null, { status: 409 });
      }

      this.storage.sql.exec("INSERT OR IGNORE INTO removed_ink VALUES (?)", stroke.output);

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

    if (!["/test/remove", "/test/remove-ink", "/test/reports"].includes(url.pathname)) {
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
          "X-Interrupt": request.headers.get("X-Interrupt") ?? "",
        },
      }),
    );
  },
};
