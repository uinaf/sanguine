import { parse } from "valibot";

import { secret } from "../../access/test/by-hand.ts";
import { Weeks } from "../../server/test/planner.ts";
import { addressOf, AskedEnd } from "../src/asked.ts";
import { openBackend } from "../src/backend.ts";
import { canvasClass } from "../src/canvas.ts";
import type { Bindings } from "../src/server.ts";

const canvas = Weeks.name;

export const Canvas = canvasClass({
  ...{ canvases: [Weeks], agents: [], objectBytes: undefined },
  passes: () => ({ secrets: [secret], watches: true, reach: "this_computer" }),
});

export { Checker } from "../src/checker.ts";

export default {
  fetch: async (request: Request, { CANVAS }: Bindings): Promise<Response> => {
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
