import worker, { Canvas as DrawingObject } from "./worker.ts";
import type { EndAccess, EndResult } from "@sanguine.build/room";
import { Drawing } from "../../page/stroke.ts";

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

    if (url.pathname !== "/test/remove") {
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
      new Request("https://profiles.invalid/remove", {
        method: "POST",
        headers: {
          "X-Writer": request.headers.get("X-Writer") ?? "",
          "X-Interrupt": request.headers.get("X-Interrupt") ?? "",
        },
      }),
    );
  },
};
