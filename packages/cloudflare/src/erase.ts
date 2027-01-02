import { type ObjectStorage, rewriteLog } from "@sanguine.build/journal/object";
import type { LongestLog, Rooms } from "@sanguine.build/room";
import { openEraser } from "@sanguine.build/room/erased";

type Parts = {
  readonly storage: Pick<ObjectStorage, "sql" | "transactionSync" | "sync">;
  readonly rooms: Pick<Rooms, "reopen">;
  readonly longest: LongestLog;
};

const mostPasses = 5;

/**
 * Takes what was in deleted objects out of the saved log, for good. A room that was open can save
 * something of the old content between two steps. So each pass ends the room first, and only a pass that
 * finds nothing is the last one. A later call goes on where one has stopped.
 */
export async function eraseObjects(
  { storage, rooms, longest }: Parts,
  canvas: string,
  ids: ReadonlySet<string>,
): Promise<void> {
  for (let pass = 0; pass < mostPasses; pass += 1) {
    await rooms.reopen(canvas);

    const eraser = openEraser(ids);

    const hasFound = await rewriteLog(storage, canvas, {
      change: eraser.take,
      check: () => {
        if (eraser.isAlive()) {
          throw new Error("an object is still on the canvas. Delete it before you erase it");
        }
      },
      longest,
    });

    if (!hasFound) {
      return;
    }
  }

  throw new Error("the canvas did not become quiet, so call it again");
}
