import { once } from "node:events";
import { rehearsal } from "./server.ts";

const file = process.argv[2];

if (!file || !process.send) {
  throw new Error("Expected a temporary file and a parent process");
}

const assets = new Map([["/ink.js", { contentType: "text/javascript", body: "draw()" }]]);
await using app = await rehearsal(file, "<main>Ink</main>", assets, Number(process.argv[3]));

process.send(app.url);

await once(process, "disconnect");
