import { Drawing } from "../../client/src/drawing/model.ts";
import { type Bindings, cloudflareServer } from "../src/server.ts";

const people = new Map([
  ["localhost", { id: "Ann" }],
  ["127.0.0.1", { id: "Ben" }],
]);

const app = cloudflareServer<Bindings>({
  canvases: [Drawing],
  person: (request) => people.get(new URL(request.url).hostname) ?? null,
});

export const { Canvas } = app;

export { Checker } from "../src/checker.ts";

export default { fetch: app.fetch };
