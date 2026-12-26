import { writeSync } from "node:fs";

import type { ClaimingJournal } from "@sanguine.build/journal";

import { watchedDisk } from "./disk.ts";
import { openReal } from "./real.ts";
import { saveTwice } from "./save.ts";

const [, , root = "", last = ""] = process.argv;
let steps = 0;
let isReady = false;

function reach(step: string): void {
  if (isReady) {
    steps += 1;

    if (steps === Number(last)) {
      writeSync(1, `died ${step}\n`);
      process.kill(process.pid, "SIGKILL");
    }
  }
}

const watched = (journal: ClaimingJournal): ClaimingJournal => ({
  ...journal,
  commit: async (batch) => {
    reach("before the entry");

    const answer = await journal.commit(batch);

    reach("after the entry");

    return answer;
  },
});

const { saves } = await openReal(root, { disk: watchedDisk(reach), around: watched });

isReady = true;

await saveTwice(saves.save, (revision) => writeSync(1, `saved ${revision}\n`));

writeSync(1, "ended\n");
