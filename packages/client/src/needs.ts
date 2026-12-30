import { type Change, RefusalReason } from "@sanguine.build/proto/v1";

import type { Item, Picture } from "./client.ts";
import type { Unsaved } from "./edits.ts";
import { type End, readEnd, runIsOver } from "./ends.ts";
import { isInitialWork } from "./initial.ts";
import type { PagePicture } from "./page.ts";

type Needs = {
  readonly objects: ReadonlyArray<string>;
  readonly parents: ReadonlyArray<string>;
  readonly isInOrder: boolean;
};

type Way = "wait" | "drop" | "choose";

const known = new WeakMap<ReadonlyArray<Change>, Needs>();

export const createdIn = (changes: ReadonlyArray<Change>): Array<string> =>
  changes.flatMap(({ kind }) => (kind.case === "create" ? [kind.value.objectId] : []));

function createsBeforeUse(changes: ReadonlyArray<Change>): boolean {
  const later = new Set(createdIn(changes));

  for (const { kind } of changes) {
    if (kind.case === "unknown") {
      continue;
    }

    if (kind.case !== "create" && later.has(kind.value.objectId)) {
      return false;
    }

    if ((kind.case === "create" || kind.case === "move") && later.has(kind.value.place.parentId)) {
      return false;
    }

    if (kind.case === "create") {
      later.delete(kind.value.objectId);
    }
  }

  return true;
}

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
    isInOrder: createsBeforeUse(changes),
  };

  known.set(changes, needs);

  return needs;
}

const isOldSetup = (item: Item): boolean =>
  "isFromBefore" in item && item.isFromBefore && isInitialWork(item.work);

const isLookedUp = (item: Item | undefined, end: End): boolean =>
  item?.isChecking === true && end !== runIsOver;

function wasMissing(item: Item | undefined, { objects, parents, isInOrder }: Needs): boolean {
  if (
    !isInOrder ||
    item?.state !== "refused" ||
    item.isChecking ||
    item.old === "ended" ||
    isOldSetup(item)
  ) {
    return false;
  }

  return (
    (item.reason === RefusalReason.objectMissing && objects.length > 0) ||
    (item.reason === RefusalReason.parentMissing && parents.length > 0)
  );
}

function wayOf(item: Item): Way {
  const end = readEnd(item);

  if (end === undefined) {
    return "wait";
  }

  const { work } = item;
  const canComeBack = work.kind === "changes" && wasMissing(item, needsOf(work.changes));
  const isFinal = !end.canSendAgain && !item.isChecking && !canComeBack;

  return isFinal || end === runIsOver || isOldSetup(item) ? "drop" : "choose";
}

type Aside = {
  readonly id: string;
  readonly end: End;
  readonly changes: ReadonlyArray<Change>;
};

const notHereYet = "This changes something that is not on this page yet.";

/**
 * A change waits for the unsaved edit that adds its node or parent. E12 still requires a click. Until
 * the canvas `isLoaded`, a node that is not here can still be on it. While the page `mayFindMore`, a
 * closed tab can still add it.
 */
export function retryOrder(
  {
    objects,
    list,
    arriving,
    mayFindMore: checkingTabs = false,
    isClosedTabUnreadable = false,
  }: Picture & Partial<Pick<PagePicture, "arriving" | "mayFindMore" | "isClosedTabUnreadable">>,
  aside: ReadonlyArray<Aside>,
  isLoaded: boolean,
) {
  const mayFindMore = checkingTabs || isClosedTabUnreadable;
  let creates: Map<string, string> | undefined;
  let ways: Map<string, Way> | undefined;
  let items: Map<string, Item> | undefined;
  const checked = new Set<string>();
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

  function canArrive(node: string): boolean {
    const how = arriving?.get(node);

    return how !== undefined && how !== "read";
  }

  function wayTo(id: string): Way | undefined {
    items ??= new Map(list.map((item) => [item.key, item]));
    ways ??= new Map([
      ...list.map((item) => [item.key, wayOf(item)] as const),
      ...aside.map(({ id: own, end }) => [own, end.canSendAgain ? "choose" : "drop"] as const),
    ]);

    const way = ways.get(id);
    const item = items.get(id);

    if (way !== "choose" || item?.work.kind !== "changes" || checked.has(id)) {
      return way;
    }

    checked.add(id);

    const needs = needsOf(item.work.changes);

    if (!wasMissing(item, needs) || mayFindMore) {
      return way;
    }

    ways.set(id, "drop");

    const canCome = [...needs.objects, ...needs.parents].every((node) => {
      if (!isLoaded || objects.has(node) || canArrive(node)) {
        return true;
      }

      const first = creator(node);

      return first !== undefined && wayTo(first) !== "drop";
    });

    if (canCome) {
      ways.set(id, "choose");
    }

    return ways.get(id);
  }

  const isWithClosedTab = (node: string) =>
    arriving?.get(node) === "closed" || arriving?.get(node) === "read";

  function nextAfter(
    first: ReadonlyArray<string>,
    absent: ReadonlyArray<string>,
  ): string | undefined {
    const found = new Set(first.map(wayTo));

    if (absent.some((node) => arriving?.get(node) === "saved")) {
      return "Wait for this page to load the saved change, or drop this one.";
    }

    if (absent.some((node) => isWithClosedTab(node) && !creator(node))) {
      return "Wait for the change from the closed tab, or drop this one.";
    }

    if (absent.some((node) => arriving?.get(node) === "sent")) {
      found.add("wait");
    }

    if (found.size !== 1) {
      return undefined;
    }

    if (found.has("wait")) {
      return "Wait until the change that adds it has an answer, or drop this one.";
    }

    return found.has("drop") ? "Drop the change that adds it first." : undefined;
  }

  function read(id: string, end: End, changes: ReadonlyArray<Change>, item?: Item): End {
    const needs = needsOf(changes);
    const isMissing = end.code === "missing" && wasMissing(item, needs);
    const isChecking = isLookedUp(item, end);

    if (!end.canSendAgain && !isMissing && !isChecking) {
      return end;
    }

    const absent = [...needs.objects, ...needs.parents].filter((id) => !objects.has(id));
    const first = absent.flatMap((node) => creator(node) ?? []);
    const isArriving = absent.some((id) => arriving?.has(id));
    const isLost = isMissing && absent.some((node) => !canArrive(node) && !creator(node));

    if (first.length || isArriving) {
      before.set(id, first);
    }

    if (isLost && !isLoaded) {
      return {
        ...end,
        message: notHereYet,
        next: "Wait until the canvas has loaded, or drop this one.",
      };
    }

    if (isLost && mayFindMore) {
      return {
        ...end,
        message: notHereYet,
        next: isClosedTabUnreadable
          ? "Wait for a version that can read the closed tab, or drop this change."
          : "Wait for this page to check closed tabs, or drop this change.",
      };
    }

    if (first.length || isArriving) {
      if (isChecking || isLost) {
        return end;
      }

      const blocked: End = {
        ...end,
        message: isMissing ? notHereYet : end.message,
        next: "Save or drop the change that adds it first.",
        canSendAgain: false,
      };

      const next = nextAfter(first, absent);

      return next === undefined ? blocked : { ...blocked, next };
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
