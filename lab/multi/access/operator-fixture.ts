import worker from "./worker.ts";
import { Canvas as Moderated } from "./moderated.ts";
import type { EndAccess, EndResult } from "@sanguine.build/room";
import { Drawing } from "../../page/stroke.ts";

export { Checker } from "./worker.ts";

export class Canvas extends Moderated {
  private hold?: ReturnType<typeof Promise.withResolvers<void>>;
  private reads?: ReturnType<typeof Promise.withResolvers<void>>;
  private waiting = 0;
  private parts = 0;

  constructor(...args: ConstructorParameters<typeof Moderated>) {
    super(...args);
    const part = this.history.readPart;
    this.history.readPart = async (...params) => {
      this.parts++;

      return part(...params);
    };

    const read = this.history.read;
    this.history.read = async (...params) => {
      const result = await read(...params);

      if (this.reads) {
        this.waiting++;

        try {
          await this.reads.promise;
        } finally {
          this.waiting--;
        }
      }

      return result;
    };
  }

  protected override async saveRotation() {
    await super.saveRotation();
    await this.hold?.promise;
  }

  protected override async finishRemoval(removal: EndAccess): Promise<EndResult> {
    if ((await this.storage.get("interrupt")) === "once") {
      await this.storage.put("interrupt", "done");
      await this.storage.sync();

      return { tag: "not_yet" };
    }

    return super.finishRemoval(removal);
  }

  override async fetch(request: Request) {
    if (request.url === "https://profiles.invalid/checkpoint") {
      const [row] = this.storage.sql.exec(
        "SELECT state FROM snapshot ORDER BY position DESC LIMIT 1",
      );

      return Response.json({ state: row?.["state"], partsRead: this.parts });
    }

    if (request.url === "https://profiles.invalid/hold-reads") {
      this.reads ??= Promise.withResolvers<void>();

      return new Response(null, { status: 204 });
    }

    if (request.url === "https://profiles.invalid/waiting-reads") {
      return Response.json(this.waiting);
    }

    if (request.url === "https://profiles.invalid/release-reads") {
      this.reads?.resolve();
      delete this.reads;

      return new Response(null, { status: 204 });
    }

    if (request.url === "https://profiles.invalid/hold-rotation") {
      this.hold = Promise.withResolvers<void>();

      return new Response(null, { status: 204 });
    }

    if (request.url === "https://profiles.invalid/release-rotation") {
      this.hold?.resolve();
      delete this.hold;

      return new Response(null, { status: 204 });
    }

    if (
      request.url === "https://profiles.invalid/remove" &&
      request.headers.get("X-Interrupt") === "once"
    ) {
      await this.storage.put("interrupt", "once");
    }

    return super.fetch(request);
  }
}

type Fixture = Parameters<typeof worker.fetch>[1] & { TEST_OPERATOR: string };

export default {
  async fetch(request: Request, env: Fixture) {
    const url = new URL(request.url);

    if (
      ![
        "/test/remove",
        "/test/checkpoint",
        "/test/hold-reads",
        "/test/waiting-reads",
        "/test/release-reads",
        "/test/hold-rotation",
        "/test/release-rotation",
        "/test/remove-ink",
        "/test/reports",
        "/test/resolve",
        "/test/pause",
        "/test/resume",
        "/test/audit",
      ].includes(url.pathname)
    ) {
      return worker.fetch(request, env);
    }

    if (
      url.hostname !== "localhost" ||
      request.method !== "POST" ||
      !env.TEST_OPERATOR ||
      request.headers.get("X-Test-Operator") !== env.TEST_OPERATOR
    ) {
      return new Response(null, { status: 403 });
    }

    return env.CANVAS.getByName(Drawing.name).fetch(
      new Request(`https://profiles.invalid${url.pathname.slice(5)}`, {
        method: "POST",
        headers: {
          "X-Writer": request.headers.get("X-Writer") ?? "",
          "X-Canvas-Stroke": request.headers.get("X-Canvas-Stroke") ?? "",
          "X-Decision": request.headers.get("X-Decision") ?? "",
          "X-Report": request.headers.get("X-Report") ?? "",
          "X-Interrupt": request.headers.get("X-Interrupt") ?? "",
        },
      }),
    );
  },
};
