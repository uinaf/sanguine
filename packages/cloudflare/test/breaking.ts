import { seat } from "../src/canvas.ts";
import type { ObjectState } from "../src/platform.ts";
import type { Bindings } from "../src/server.ts";

/** Its room breaks at the first message, and remembers that. */
export class Canvas {
  readonly #state: ObjectState;
  #isBroken = false;

  constructor(state: ObjectState) {
    this.#state = state;
  }

  async fetch(request: Request): Promise<Response> {
    if (request.headers.get("upgrade") !== "websocket") {
      return new Response(this.#isBroken ? "broken" : "whole");
    }

    const join = () => ({
      receive: () => {
        this.#isBroken = true;
        throw new Error("half of it is done");
      },
      leave: () => {},
    });

    const end = (reason: string) => {
      this.#state.abort(reason);
    };

    return seat({ join }, end, { canvas: "plan", person: "you" });
  }
}

export { Checker } from "../src/checker.ts";

export default {
  fetch: (request: Request, { CANVAS }: Bindings) => CANVAS.getByName("plan").fetch(request),
};
