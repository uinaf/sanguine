import { Checker as Shipped } from "../src/checker.ts";
import { type ObjectState, openSocket } from "../src/platform.ts";

export class Checker extends Shipped {
  readonly #state: ObjectState;
  #fault: string | null = null;

  constructor(state: ObjectState) {
    super();
    this.#state = state;
  }

  override async fetch(request: Request): Promise<Response> {
    const url = new URL(request.url);

    if (url.pathname === "/fault") {
      this.#fault = url.searchParams.get("kind");

      return new Response("armed");
    }

    const fault = this.#fault;
    this.#fault = null;
    // oxlint-disable-next-line no-console -- The test counts requests to the other Worker.
    console.log("external check");

    if (fault === "abort") {
      const { socket, answer } = openSocket();
      socket.accept();
      socket.addEventListener("message", () => this.#state.abort("checker stopped"));

      return answer;
    }

    if (fault === "version") {
      url.pathname = "/other-version";

      return super.fetch(new Request(url, request));
    }

    return super.fetch(request);
  }
}
