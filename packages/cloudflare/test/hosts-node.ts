import { startLocalServer } from "@sanguine.build/server";

import { Drawing } from "../../client/src/drawing/model.ts";

await startLocalServer({
  canvases: [Drawing],
  people: [{ name: "Ann" }, { name: "Ben" }],
  port: Number(process.argv[2]),
});
