import type { Env } from "../worker/config.ts";
import site from "../worker/worker.ts";

export { Canvas, Checker, Entrance } from "../worker/worker.ts";

export default {
  fetch: async (request: Request, env: Env): Promise<Response> => {
    const url = new URL(request.url);

    if (url.pathname === "/test/direct") {
      return env.CANVAS.getByName("drawing-6").fetch(
        new Request("https://canvas.invalid/?canvas=drawing", {
          headers: { upgrade: "websocket" },
        }),
      );
    }

    return site.fetch(request, env);
  },
};
