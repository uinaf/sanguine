import { writeFile } from "node:fs/promises";

import { startApp } from "@sanguine.build/testing";
// oxlint-disable-next-line vite-plus/prefer-vite-plus-imports
import { test } from "vitest";

test("a test that never ends, and never closes its app", async () => {
  const { url } = await startApp("server.ts");

  await writeFile("url.txt", url);
  await new Promise(() => {});
});
