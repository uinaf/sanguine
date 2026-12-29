import type fs from "node:fs";
import { mkdtempDisposable } from "node:fs/promises";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { expect, test, vi } from "vite-plus/test";
import { rehearsal } from "./server.ts";

vi.mock("node:fs", async (load) => ({
  ...(await load<typeof fs>()),
  statfsSync: () => ({ bavail: 1, blocks: 1_000_000, bsize: 4096 }),
}));

test("the shared drawing warns about its nearly full disk before the first visitor", async () => {
  await using dir = await mkdtempDisposable(join(tmpdir(), "drawing-"));
  using report = vi.spyOn(console, "error").mockImplementation(() => {});
  await using app = await rehearsal(join(dir.path, "room.db"), "", new Map());
  expect(app.port).toBeGreaterThan(0);
  expect(report).toHaveBeenCalledWith(
    expect.objectContaining({
      message: expect.stringContaining("The disk has only"),
    }),
  );
});
