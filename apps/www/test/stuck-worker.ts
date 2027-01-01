import { Canvas as Drawing } from "../worker/worker.ts";

export { Checker, default, Entrance } from "../worker/worker.ts";

/** It stores no removal and says nothing for a minute. */
export class Canvas extends Drawing {
  override readonly fetch = async (request: Request): Promise<Response> => {
    if (new URL(request.url).pathname === "/end-access") {
      await new Promise((resolve) => {
        setTimeout(resolve, 60_000);
      });
    }

    return super.fetch(request);
  };
}
