import { addressOf } from "../../../packages/cloudflare/src/asked.ts";
import type { Env } from "../worker/config.ts";
import site, { Canvas as Drawing } from "../worker/worker.ts";

export { Checker, Entrance } from "../worker/worker.ts";

let hears: "always" | "until it hides" | "never" = "always";

/** The tests tell it when it takes no connection. */
export class Canvas extends Drawing {
  override readonly fetch = async (request: Request): Promise<Response> => {
    const { pathname, searchParams } = new URL(request.url);

    if (pathname === "/hears") {
      const wanted = searchParams.get("when");

      hears = wanted === "never" || wanted === "until it hides" ? wanted : "always";

      return new Response();
    }

    if (request.headers.get("upgrade") === "websocket" && hears === "never") {
      return new Response(null, { status: 503 });
    }

    if (pathname === "/hide" && hears === "until it hides") {
      hears = "never";
    }

    return super.fetch(request);
  };
}

export default {
  fetch: (request: Request, env: Env): Promise<Response> => {
    const { pathname, search } = new URL(request.url);
    const room = env.CANVAS.getByName("drawing-6");

    switch (pathname) {
      case "/test/hears":
        return room.fetch(new Request(`https://canvas.invalid/hears${search}`));
      case "/test/reached":
        return room.fetch(new Request(addressOf({ canvas: "drawing" }, "/reached")));
      default:
        return site.fetch(request, env);
    }
  },
};
