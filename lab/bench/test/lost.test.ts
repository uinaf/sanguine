import { mkdtemp, readFile, rm } from "node:fs/promises";
import { tmpdir } from "node:os";
import { join } from "node:path";

import { afterEach, beforeEach, expect, test } from "vite-plus/test";

import { newServer, type Server } from "../server.ts";
import { countSyncs } from "../syncs.ts";
import { newTabs } from "../tabs.ts";

let folder: string;
let server: Server;

beforeEach(async () => {
  folder = await mkdtemp(join(tmpdir(), "sanguine-lost-"));
  server = await newServer(folder, await countSyncs(folder));
  await server.start();
});

afterEach(async () => {
  server.kill();
  await rm(folder, { recursive: true, force: true });
});

test("a tab that loses the server says so and does not wait for ever", async () => {
  const core = await readFile(join(import.meta.dirname, "../../../blood/dist/core.wasm"));
  const tabs = newTabs(server.port, await WebAssembly.compile(core));

  try {
    await tabs.open();
    server.kill();
    await expect(tabs.settle()).rejects.toThrow("a tab lost its connection");
  } finally {
    await tabs.close();
  }
});

test("a server that ended by itself cannot be stopped as if it were fine", async () => {
  const answer = server.look();

  server.kill();
  await answer.catch(() => {});
  await expect(server.look()).rejects.toThrow();
  await expect(server.stop()).rejects.toThrow("the server ended by itself");
});
