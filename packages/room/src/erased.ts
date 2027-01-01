import { decodeEntry } from "@sanguine.build/proto/v1";

import { withoutHidden } from "./hidden.ts";
import { Broken } from "./sending.ts";

/**
 * Takes the log of a canvas from its first entry on, and empties the fields of these objects for good.
 * `isAlive` says if one of them is still on the canvas after the last entry that it took.
 */
export function openEraser(ids: ReadonlySet<string>) {
  const alive = new Set<string>();

  function follow(entry: Uint8Array): void {
    const read = decodeEntry(entry);

    if (!read.ok) {
      throw new Broken(`an entry cannot be read, so nothing is erased: ${read.refusal.reason}`);
    }

    const { kind } = read.value;

    if (kind.case === "edit") {
      for (const change of kind.value.changes) {
        if (change.kind.case === "created") {
          alive.add(change.kind.value.objectId);
        } else if (change.kind.case === "deleted") {
          alive.delete(change.kind.value.object.id);
        }
      }
    } else if (kind.case === "undo") {
      for (const { objectId, removed } of kind.value.objects) {
        if (removed) {
          alive.delete(objectId);
        }
      }

      for (const { object } of kind.value.returned) {
        alive.add(object.id);
      }
    }
  }

  return {
    take: (entry: Uint8Array): Uint8Array | undefined => {
      follow(entry);

      const erased = withoutHidden(entry, ids);

      return Buffer.compare(erased, entry) === 0 ? undefined : erased;
    },
    isAlive: (): boolean => !alive.isDisjointFrom(ids),
  };
}
