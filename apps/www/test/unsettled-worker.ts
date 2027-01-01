import { Canvas as Drawing } from "../worker/worker.ts";

export { Checker, default, Entrance } from "../worker/worker.ts";

/** It never stores a removal. */
export class Canvas extends Drawing {
  override readonly fetch = async (request: Request): Promise<Response> => {
    if (new URL(request.url).pathname === "/end-access") {
      return Response.json({ tag: "not_yet" });
    }

    return super.fetch(request);
  };
}
