import { array, parse, string } from "valibot";

import { Weeks } from "../../server/test/planner.ts";
import { AskedEnd } from "../src/asked.ts";
import { type Bindings, cloudflareServer } from "../src/server.ts";

type Env = Bindings & { readonly SECRET: string };

const app = cloudflareServer<Env>({ canvases: [Weeks], secrets: ({ SECRET }) => [SECRET] });

export const { Canvas } = app;

export { Checker } from "../src/checker.ts";

export default {
  fetch: async (request: Request, env: Env): Promise<Response> => {
    const { pathname } = new URL(request.url);

    if (pathname === "/hide" || pathname === "/erase") {
      const ids = new Set(parse(array(string()), await request.json()));

      try {
        await (pathname === "/hide"
          ? app.hide(env, Weeks.name, ids)
          : app.erase(env, Weeks.name, ids));
      } catch (error) {
        return new Response(String(error), { status: 409 });
      }

      return new Response();
    }

    if (pathname !== "/backend") {
      return app.fetch(request, env);
    }

    if (request.method === "GET") {
      return Response.json(await app.reached(env, Weeks.name));
    }

    const { requestId, ...asked } = parse(AskedEnd, await request.json());

    return Response.json(
      await app.endAccess(env, Weeks.name, { ...asked, requestId: new Uint8Array(requestId) }),
    );
  },
};
