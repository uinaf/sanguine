import { ask, openCore, StateCopy } from "@sanguine.build/core";
import type { Journal, SnapshotPlace, Snapshots } from "@sanguine.build/journal";
import { unpackPart } from "@sanguine.build/proto/v1/pack";
import { readObjects } from "../../apps/www/src/room/receipt.ts";

type Reader = Pick<Journal, "read"> & Pick<Snapshots, "listSnapshots" | "readPart">;

/** Read one fixed position without borrowing the live room's core or returning log bytes. */
export async function seek(
  module: WebAssembly.Module,
  journal: Reader,
  place: SnapshotPlace,
  position: number,
  signal: AbortSignal,
) {
  signal.throwIfAborted();
  const list = await journal.listSnapshots(place);

  if (
    list.tag !== "snapshots" ||
    !Number.isSafeInteger(position) ||
    position < 0 ||
    position > list.head
  ) {
    throw new Error("Unavailable position");
  }

  const start = list.snapshots
    .filter((item) => item.state === "checked" && item.position <= position)
    .sort((a, b) => b.position - a.position)[0];

  const checkpoint = start?.position ?? 0;

  if (checkpoint < list.start - 1 && checkpoint < position) {
    throw new Error("Missing history");
  }

  const core = await openCore(module);

  if (start) {
    for (let number = 0; number < start.parts; number++) {
      signal.throwIfAborted();
      const part = await journal.readPart(place, start.name, number);

      if (part.tag !== "part") {
        throw new Error("Unavailable checkpoint");
      }

      const raw = await unpackPart(part.bytes);

      if (!raw.ok || ask(core, { case: "loadPart", value: { part: raw.bytes } }).case !== "done") {
        throw new Error("Unreadable checkpoint");
      }
    }
  }

  let after = checkpoint;

  while (after < position) {
    signal.throwIfAborted();
    const page = await journal.read({ ...place, log: "" }, after);

    if (page.tag !== "entries" || page.head < position || !page.entries.length) {
      throw new Error("Missing history");
    }

    const entries = page.entries.slice(0, position - after).map((item, index) => {
      if (item.position !== after + index + 1) {
        throw new Error("Nonconsecutive history");
      }

      return item.entry;
    });

    if (ask(core, { case: "load", value: { after, entries } }).case !== "done") {
      throw new Error("Unreadable history");
    }

    after += entries.length;
  }

  signal.throwIfAborted();
  const objects = readObjects(core, StateCopy.confirmed);

  return { checkpoint, objects };
}
