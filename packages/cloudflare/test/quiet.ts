import { hosted } from "../../server/test/host-canvases.ts";
import type { ObjectState } from "../src/platform.ts";
import { type Bindings, cloudflareServer } from "../src/server.ts";

const app = cloudflareServer<Bindings>({ ...hosted, person: () => ({ id: "you" }) });

/** The shipped object on a disk that can keep it waiting for its proof, or refuse it. */
export class Canvas {
  readonly #canvas: InstanceType<typeof app.Canvas>;
  #gate = Promise.resolve();
  #open = (_isRefused: boolean): void => {};
  #isAsked = false;

  constructor({ storage }: ObjectState) {
    this.#canvas = new app.Canvas({
      storage: {
        sql: storage.sql,
        transactionSync: (work) => storage.transactionSync(work),
        get: (key) => storage.get(key),
        sync: () => storage.sync(),
        put: async (key, value) => {
          this.#isAsked = true;
          await this.#gate;
          await storage.put(key, value);
        },
      },
    });
  }

  async fetch(request: Request): Promise<Response> {
    const { pathname } = new URL(request.url);

    if (pathname === "/disk/waits") {
      this.#isAsked = false;
      this.#gate = new Promise((resolve, reject) => {
        this.#open = (isRefused) => {
          if (isRefused) {
            reject(new Error("this object is not current any more"));
          } else {
            resolve();
          }
        };
      });
    } else if (pathname === "/disk/works" || pathname === "/disk/refuses") {
      this.#open(pathname === "/disk/refuses");
    } else if (pathname !== "/disk") {
      return this.#canvas.fetch(request);
    }

    return new Response(this.#isAsked ? "asked" : "not asked");
  }
}

export default {
  fetch: (request: Request, env: Bindings) =>
    new URL(request.url).pathname.startsWith("/disk")
      ? env.CANVAS.getByName("plan").fetch(request)
      : app.fetch(request, env),
};
