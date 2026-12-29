import { type Bindings, cloudflareServer } from "../../packages/cloudflare/src/server.ts";
import { Drawing } from "../page/stroke.ts";

const app = cloudflareServer<Bindings>({
  canvases: [Drawing],
  person: (request) => (new URL(request.url).hostname === "localhost" ? { id: "you" } : null),
});

export const { Canvas } = app;

export { Checker } from "../../packages/cloudflare/src/checker.ts";

export default { fetch: app.fetch };
