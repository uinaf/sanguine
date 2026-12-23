import { appendFile, readFile } from "node:fs/promises";
import { createServer } from "node:http";
import { join } from "node:path";

import { function_ as callable, parse } from "valibot";

function setting(name: string): string {
  const value = process.env[name];

  if (value === undefined) {
    throw new Error(`${name} is missing. Start the lab with: pnpm lab`);
  }

  return value;
}

async function askBlood(left: number, right: number): Promise<string> {
  const file = join(import.meta.dirname, "../blood/dist/placeholder.wasm");
  const { instance } = await WebAssembly.instantiate(await readFile(file), {});
  const add = parse(callable(), instance.exports["placeholder_add"]);

  return String(add(left, right));
}

const checkout = setting("SANGUINE_CHECKOUT");
const starts = join(setting("SANGUINE_STORAGE"), "starts.log");
const sum = await askBlood(2, 3);

await appendFile(starts, `${new Date().toISOString()}\n`);

const count = (await readFile(starts, "utf8")).trim().split("\n").length;
const page = `<!doctype html><title>Sanguine lab</title><p>Checkout ${checkout} started ${count} times. Blood says 2 + 3 = ${sum}.</p>`;

const server = createServer((request, response) => {
  if (request.url === "/health") {
    response.end(checkout);
  } else {
    response.setHeader("content-type", "text/html; charset=utf-8");
    response.end(page);
  }
});

server.listen(Number(setting("SANGUINE_PORT")), "127.0.0.1");

function stop(): void {
  server.close();
  server.closeAllConnections();
  process.stdin.destroy();
}

process.once("SIGTERM", stop);

process.stdin.resume().once("end", stop);
