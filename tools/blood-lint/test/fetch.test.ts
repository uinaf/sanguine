import { once } from "node:events";
import { mkdtemp, readdir, rm } from "node:fs/promises";
import { createServer } from "node:net";
import { tmpdir } from "node:os";
import { join } from "node:path";

import { number, object, parse } from "valibot";
import { expect, test, vi } from "vite-plus/test";

import { fetchCompiler } from "../parser/build.ts";

test("a server that never answers cannot stop the fetch of the compiler", async () => {
  const folder = await mkdtemp(join(tmpdir(), "sanguine-fetch-"));
  let calls = 0;
  const silent = createServer(() => (calls += 1)).listen(0, "127.0.0.1");

  await once(silent, "listening");

  const { port } = parse(object({ port: number() }), silent.address());

  vi.stubEnv("GIT_CONFIG_COUNT", "1");
  vi.stubEnv("GIT_CONFIG_KEY_0", `url.http://127.0.0.1:${port}/.insteadOf`);
  vi.stubEnv("GIT_CONFIG_VALUE_0", "https://github.com/");

  try {
    await expect(fetchCompiler(folder, 1000)).rejects.toThrow(
      /try 2 of 2: git fetch failed: it ran longer than its limit of 1 s and was stopped$/u,
    );
    expect(calls).toBe(2);
    expect(await readdir(folder)).toEqual([]);
  } finally {
    vi.unstubAllEnvs();
    silent.close();
    await rm(folder, { recursive: true, force: true });
  }
}, 20_000);
