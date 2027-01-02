import { clock, time } from "./time.ts";
import { parse } from "valibot";

import { secret } from "../../access/test/by-hand.ts";
import { Weeks } from "../../server/test/planner.ts";
import { addressOf, AskedEnd } from "../src/asked.ts";
import { openBackend } from "../src/backend.ts";
import { canvasClass } from "../src/canvas.ts";
import type { Bindings } from "../src/server.ts";

const canvas = Weeks.name;

const Shipped = canvasClass({
  ...{ canvases: [Weeks], agents: [], objectBytes: undefined, clock },
  passes: () => ({ secrets: [secret], watches: true, reach: "this_computer" }),
});

export class Canvas extends Shipped {
  override readonly fetch = async (request: Request): Promise<Response> => {
    const url = new URL(request.url);

    if (url.pathname === "/test/clock") {
      time.advance(Number(url.searchParams.get("by")));
    } else if (url.pathname !== "/test/status") {
      return super.fetch(request);
    }

    return Response.json({ now: Date.now(), sleeping: time.sleeping() });
  };
}

export { Checker } from "../src/checker.ts";

export default {
  fetch: async (request: Request, { CANVAS }: Bindings): Promise<Response> => {
    const { pathname } = new URL(request.url);

    if (pathname === "/test/clock" || pathname === "/test/status") {
      return CANVAS.getByName(canvas).fetch(request);
    }

    if (request.headers.get("upgrade") === "websocket") {
      const person = new URL(request.url).searchParams.get("as") ?? undefined;

      return CANVAS.getByName(canvas).fetch(new Request(addressOf({ canvas, person }), request));
    }

    const backend = openBackend(CANVAS);

    if (request.method === "GET") {
      return Response.json(await backend.reached(canvas));
    }

    const { requestId, ...asked } = parse(AskedEnd, await request.json());

    try {
      return Response.json(
        await backend.endAccess(canvas, { ...asked, requestId: new Uint8Array(requestId) }),
      );
    } catch (error) {
      return new Response(String(error), { status: 409 });
    }
  },
};
