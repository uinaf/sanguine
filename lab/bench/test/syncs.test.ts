import { execFile } from "node:child_process";
import { mkdtemp, rm } from "node:fs/promises";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { promisify } from "node:util";

import { expect, test } from "vite-plus/test";

import { countSyncs } from "../syncs.ts";

const program = `
  const { fdatasyncSync, fsyncSync, openSync, writeSync } = require("node:fs");
  const file = openSync(process.argv[1], "w");
  writeSync(file, "not a sync");
  for (let i = 0; i < 5; i += 1) fsyncSync(file);
  for (let i = 0; i < 2; i += 1) fdatasyncSync(file);
`;

test("counts each sync of each process, and nothing else", async () => {
  const folder = await mkdtemp(join(tmpdir(), "sanguine-syncs-"));

  try {
    const { env, read } = await countSyncs(folder);

    const run = () =>
      promisify(execFile)(process.execPath, ["-e", program, join(folder, "file")], {
        env: { ...process.env, ...env },
      });

    expect(read()).toBe(0);
    await run();
    expect(read()).toBe(7);
    await run();
    expect(read()).toBe(14);
  } finally {
    await rm(folder, { recursive: true, force: true });
  }
});
