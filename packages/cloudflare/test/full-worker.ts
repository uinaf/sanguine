import { openObjectJournal } from "@sanguine.build/journal/object";

import { nameBytes, objectSpace } from "../../journal/src/budget.ts";
import { hosted } from "../../server/test/host-canvases.ts";
import type { ObjectState } from "../src/platform.ts";
import { type Bindings, cloudflareServer } from "../src/server.ts";

// oxlint-disable-next-line no-console -- The test reads only the output, and errors go elsewhere.
console.error = console.log;

const objectBytes = 16 * 1024 * 1024;
const line = objectBytes - objectSpace.leastReserveBytes;

const app = cloudflareServer<Bindings>({ ...hosted, objectBytes, person: () => ({ id: "you" }) });

async function saveMany(storage: ObjectState["storage"]): Promise<string> {
  const journal = openObjectJournal(storage, () => "history", objectBytes);
  const canvas = "c".repeat(nameBytes);
  const claim = await journal.claim(canvas, "", "attempt");

  if (claim.tag !== "claimed") {
    return claim.tag;
  }

  const places = Array.from({ length: 256 }, (_, at) => at);

  const { tag } = await journal.commit({
    ...{ canvas, history: claim.history, fence: claim.fence, log: "l".repeat(nameBytes) },
    ...{ expectedHead: 0, batchId: "many", entries: places.map(() => new Uint8Array(80)) },
    edits: places.map((at) => ({
      ...{ madeAt: at, random: new Uint8Array(10), position: at + 1, digest: new Uint8Array(32) },
    })),
  });

  return tag;
}

type Limited = ObjectState & {
  readonly storage: { readonly sql: { readonly setMaxPageCountForTest: (pages: number) => void } };
};

/** An object whose SQLite is really full at `objectBytes`, and that the test can fill and empty. */
export class Canvas extends app.Canvas {
  readonly #storage: ObjectState["storage"];

  constructor(state: Limited, env: Bindings) {
    state.storage.sql.setMaxPageCountForTest(objectBytes / 4096);
    super(state, env);
    this.#storage = state.storage;
    // oxlint-disable-next-line no-console -- The test counts the starts of the object.
    console.log("the object starts");
  }

  override readonly fetch = async (request: Request): Promise<Response> => {
    const { pathname, searchParams } = new URL(request.url);

    if (pathname === "/fill") {
      const wanted = line - Number(searchParams.get("leave"));

      this.#storage.sql.exec("CREATE TABLE IF NOT EXISTS ballast (bytes BLOB)");

      while (this.#storage.sql.databaseSize < wanted) {
        this.#storage.sql.exec("INSERT INTO ballast VALUES (zeroblob(3000))");
      }

      return new Response("filled");
    }

    if (pathname === "/save-many") {
      const answer = await saveMany(this.#storage);
      const isAbove = this.#storage.sql.databaseSize > line + 2_000_000;

      return new Response(`${answer}, ${isAbove ? "far above the line" : "below the line"}`);
    }

    if (pathname === "/empty") {
      this.#storage.sql.exec("DELETE FROM ballast");

      return new Response("emptied");
    }

    return super.fetch(request);
  };
}

export { Checker } from "../src/checker.ts";

export default {
  fetch: (request: Request, env: Bindings): Promise<Response> =>
    ["/fill", "/save-many", "/empty"].includes(new URL(request.url).pathname)
      ? env.CANVAS.getByName("plan").fetch(request)
      : app.fetch(request, env),
};
