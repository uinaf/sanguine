import { clock, time } from "./time.ts";
import { hosted } from "../../server/test/host-canvases.ts";
import { canvasClass } from "../src/canvas.ts";
import type { ObjectState } from "../src/platform.ts";
import { type Bindings, cloudflareServer } from "../src/server.ts";

const app = cloudflareServer<Bindings>({ ...hosted, person: () => ({ id: "you" }) });

const Shipped = canvasClass<Bindings>({ ...hosted, objectBytes: undefined, clock });

const notCurrent = () => new Error("this object is not current any more");

/** The shipped object on a disk that can keep it waiting for its proof, or refuse every write. */
export class Canvas {
  readonly #canvas: InstanceType<typeof Shipped>;
  #gate = Promise.resolve();
  #open = (_isRefused: boolean): void => {};
  #isAsked = false;
  #isRefused = false;

  constructor(state: ObjectState, env: Bindings) {
    const { storage } = state;

    const ours: ObjectState = {
      abort: (reason) => {
        state.abort(reason);
      },
      storage: {
        sql: storage.sql,
        transactionSync: (work) => storage.transactionSync(work),
        get: (key) => storage.get(key),
        sync: async () => {
          if (this.#isRefused) {
            throw notCurrent();
          }

          await storage.sync();
        },
        put: async (key, value) => {
          this.#isAsked = true;
          await this.#gate;
          await storage.put(key, value);
        },
      },
    };

    this.#canvas = new Shipped(ours, env);
  }

  async fetch(request: Request): Promise<Response> {
    const url = new URL(request.url);
    const { pathname } = url;

    if (pathname === "/test/clock") {
      time.advance(Number(url.searchParams.get("by")));

      return new Response("done");
    }

    if (pathname === "/disk/waits") {
      this.#isAsked = false;
      this.#gate = new Promise((resolve, reject) => {
        this.#open = (isRefused) => {
          if (isRefused) {
            reject(notCurrent());
          } else {
            resolve();
          }
        };
      });
    } else if (pathname === "/disk/works" || pathname === "/disk/refuses") {
      this.#isRefused = pathname === "/disk/refuses";
      this.#open(this.#isRefused);
    } else if (pathname !== "/disk") {
      return this.#canvas.fetch(request);
    }

    return new Response(this.#isAsked ? "asked" : "not asked");
  }
}

export { Checker } from "../src/checker.ts";

export default {
  fetch: (request: Request, env: Bindings) => {
    const { pathname } = new URL(request.url);

    return pathname.startsWith("/disk") || pathname === "/test/clock"
      ? env.CANVAS.getByName("plan").fetch(request)
      : app.fetch(request, env);
  },
};
