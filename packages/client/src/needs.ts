import { type Change, RefusalReason } from "@sanguine.build/proto/v1";

import type { Item, Picture } from "./client.ts";
import type { Unsaved } from "./edits.ts";
import type { End } from "./ends.ts";
import { isInitialWork } from "./initial.ts";

type Needs = { readonly objects: ReadonlyArray<string>; readonly parents: ReadonlyArray<string> };

const known = new WeakMap<ReadonlyArray<Change>, Needs>();

const createdIn = (changes: ReadonlyArray<Change>): Array<string> =>
  changes.flatMap(({ kind }) => (kind.case === "create" ? [kind.value.objectId] : []));

function needsOf(changes: ReadonlyArray<Change>): Needs {
  const before = known.get(changes);

  if (before !== undefined) {
    return before;
  }

  const own = new Set(["", ...createdIn(changes)]);
  const others = (ids: ReadonlyArray<string>) => [...new Set(ids).difference(own)];

  const needs = {
    objects: others(
      changes.flatMap(({ kind }) =>
        kind.case === "create" || kind.case === "unknown" ? [] : [kind.value.objectId],
      ),
    ),
    parents: others(
      changes.flatMap(({ kind }) =>
        kind.case === "create" || kind.case === "move" ? [kind.value.place.parentId] : [],
      ),
    ),
  };

  known.set(changes, needs);

  return needs;
}

function wasMissing(item: Item | undefined, { objects, parents }: Needs): boolean {
  if (
    item?.state !== "refused" ||
    item.isChecking ||
    item.old === "ended" ||
    (item.isFromBefore && isInitialWork(item.work))
  ) {
    return false;
  }

  return (
    (item.reason === RefusalReason.objectMissing && objects.length > 0) ||
    (item.reason === RefusalReason.parentMissing && parents.length > 0)
  );
}

type Aside = { readonly id: string; readonly changes: ReadonlyArray<Change> };

/** A change waits for the unsaved edit that adds its node or parent. E12 still requires a click. */
export function retryOrder({ objects, list }: Picture, aside: ReadonlyArray<Aside>) {
  let creates: Map<string, string> | undefined;
  const before = new Map<string, Array<string>>();

  function creator(node: string): string | undefined {
    if (!creates) {
      creates = new Map();

      for (const { key, state, work } of list) {
        if (state !== "saved" && work.kind === "changes") {
          for (const id of createdIn(work.changes)) {
            creates.set(id, key);
          }
        }
      }

      for (const { id, changes } of aside) {
        for (const node of createdIn(changes)) {
          creates.set(node, id);
        }
      }
    }

    return creates.get(node);
  }

  function read(id: string, end: End, changes: ReadonlyArray<Change>, item?: Item): End {
    const needs = needsOf(changes);
    const isMissing = end.code === "missing" && wasMissing(item, needs);

    if (!end.canSendAgain && !isMissing) {
      return end;
    }

    const absent = [...needs.objects, ...needs.parents].filter((id) => !objects.has(id));
    const first = absent.flatMap((node) => creator(node) ?? []);

    if (first.length) {
      before.set(id, first);

      return {
        ...end,
        message: isMissing ? "This changes something that is not saved yet." : end.message,
        next: "Save or drop the change that adds it first.",
        canSendAgain: false,
      };
    }

    return isMissing && absent.length === 0
      ? {
          ...end,
          message: "The missing node is on the canvas now.",
          next: "Send it again, or drop it. It can undo newer work.",
          canSendAgain: true,
        }
      : end;
  }

  function order(all: ReadonlyArray<Unsaved>): ReadonlyArray<Unsaved> {
    if (!before.size) {
      return all;
    }

    const left = new Map(all.map((each) => [each.id, each]));
    const ordered: Array<Unsaved> = [];

    function offer(id: string) {
      const each = left.get(id);

      if (each) {
        left.delete(id);
        before.get(id)?.forEach(offer);
        ordered.push(each);
      }
    }

    for (const { id } of all) {
      offer(id);
    }

    return ordered;
  }

  return { read, order };
}
