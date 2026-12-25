import { writeSync } from "node:fs";

import { openFolder } from "../src/folder.ts";
import { watchedDisk } from "./disk.ts";

const [, , root = "", last = "", ...names] = process.argv;
let steps = 0;

const disk = watchedDisk((step) => {
  if (isReady) {
    steps += 1;

    if (steps === Number(last)) {
      writeSync(1, `died ${step}\n`);
      process.kill(process.pid, "SIGKILL");
    }
  }
});

let isReady = false;

const files = await openFolder(root, {
  disk,
  tell: (problem) => {
    throw new Error(problem);
  },
});

isReady = true;

for (const name of names) {
  await files.put(name, new Uint8Array(100_000).fill(7));
  writeSync(1, `put ${name}\n`);
}

writeSync(1, "ended\n");
