import worker from "./worker.ts";
import { Drawing } from "../../page/stroke.ts";

export { Canvas, Checker } from "./worker.ts";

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
        headers: { "X-Writer": request.headers.get("X-Writer") ?? "" },
      }),
    );
  },
};
