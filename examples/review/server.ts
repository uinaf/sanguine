import { readFile } from "node:fs/promises";
import { createServer, type IncomingMessage, type ServerResponse } from "node:http";
import { number, object, parse } from "valibot";
import { openIncident } from "./incident.ts";
import { page } from "./page.ts";

const coreUrl = new URL(import.meta.resolve("@sanguine.build/core/core.wasm"));
const session = await openIncident(await WebAssembly.compile(await readFile(coreUrl)));
const css = await readFile(new URL("./style.css", import.meta.url), "utf8");
const people = new Map<string, string>();

async function serve(request: IncomingMessage, response: ServerResponse) {
  response.setHeader("Cache-Control", "no-store");
  response.setHeader(
    "Content-Security-Policy",
    "default-src 'none'; style-src 'unsafe-inline'; form-action 'self'; frame-ancestors 'none'",
  );

  if (request.headers.host !== `localhost:${request.socket.localPort}` || request.url !== "/") {
    response.writeHead(404).end();

    return;
  }

  const cookie = /(?:^|; *)review=([\w-]+)/u.exec(request.headers.cookie ?? "")?.[1];
  let person = people.get(cookie ?? "");

  if (!person) {
    const id = crypto.randomUUID();
    person = `Reviewer ${people.size + 1}`;
    people.set(id, person);
    response.setHeader("Set-Cookie", `review=${id}; HttpOnly; SameSite=Strict; Path=/`);
  }

  if (request.method === "POST" && request.headers.origin === `http://${request.headers.host}`) {
    let body = "";

    for await (const part of request.setEncoding("utf8")) {
      body += String(part);

      if (body.length > 5000) {
        response.writeHead(413).end();

        return;
      }
    }

    const form = new URLSearchParams(body);
    await session(
      person,
      form.get("action") ?? "",
      form.get("text") ?? "",
      form.get("subject") ?? "",
    );
    response.writeHead(303, { Location: "/" }).end();

    return;
  }

  if (request.method !== "GET") {
    response.writeHead(405).end();

    return;
  }

  const content = page(await session(person));
  response.writeHead(200, { "Content-Type": "text/html; charset=utf-8" });
  response.end(`<!doctype html><html lang="en"><meta charset="utf-8">
      <meta name="viewport" content="width=device-width, initial-scale=1">
      <title>Incident review</title>
      <style>body { width:92%; margin:auto; color:#f8f8f8; background:#080808; font:16px/1.55 system-ui }${css}</style>
      <main id="review">${content}<p>Shared on this computer. <a style="color:inherit" href="/">Refresh review</a></p></main></html>`);
}

const server = createServer((request, response) => {
  serve(request, response).catch(() => {
    response
      .writeHead(409, { "Content-Type": "text/html" })
      .end('Cannot complete this action. <a href="/">Refresh review</a>');
  });
});

server.listen(Number(process.env["PORT"] ?? 4000), "127.0.0.1", () => {
  const { port } = parse(object({ port: number() }), server.address());
  console.log(`http://localhost:${port}`);
});
