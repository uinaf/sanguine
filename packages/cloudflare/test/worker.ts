import { hosted } from "../../server/test/host-canvases.ts";
import { type Bindings, cloudflareServer } from "../src/server.ts";

const app = cloudflareServer<Bindings>({
  ...hosted,
  person: (request) => {
    const id = new URL(request.url).searchParams.get("as") ?? "you";

    return id === "nobody" ? null : { id };
  },
});

export const { Canvas } = app;

export { Checker } from "../src/checker.ts";

export default { fetch: app.fetch };
