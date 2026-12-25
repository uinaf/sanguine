import { defineCanvas, defineNode, field } from "@sanguine.build/core/define";
import { startLocalServer } from "@sanguine.build/server";

const Card = defineNode("Card", {
  ...{ fields: { title: field.string() }, label: "title" },
  size: { width: 1, height: 1 },
});

const server = await startLocalServer({
  canvases: [defineCanvas("plan", { nodes: [Card] })],
  port: 0,
});

const { port } = new URL(server.url);

for (const address of ["127.0.0.1", "[::1]"]) {
  const { status } = await fetch(`http://${address}:${port}/sanguine/`);

  console.log(address, status);
}

const { promise, resolve } = Promise.withResolvers<string>();

const socket = new WebSocket(`${server.url.replace("http", "ws")}/sanguine/canvas/plan`);

socket.addEventListener("error", () => {
  resolve("refused without a page");
});

socket.addEventListener("open", () => {
  resolve("open");
});

console.log(await promise);

await server[Symbol.asyncDispose]();
