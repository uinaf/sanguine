import type { Change } from "@sanguine.build/proto/v1";

import type { Picture } from "../client.ts";
import { orderBytes } from "./limits.ts";

export function compareKeys(one: Uint8Array, other: Uint8Array): number {
  const length = Math.min(one.length, other.length);

  for (let at = 0; at < length; at += 1) {
    const difference = (one[at] ?? 0) - (other[at] ?? 0);

    if (difference) {
      return difference;
    }
  }

  return one.length - other.length;
}

/** In UTF-8 the first differing code point decides, including outside the basic plane. */
export function compareIds(one: string, other: string): number {
  const length = Math.min(one.length, other.length);

  for (let at = 0; at < length; at += 1) {
    const difference = (one.codePointAt(at) ?? 0) - (other.codePointAt(at) ?? 0);

    if (difference) {
      return difference;
    }
  }

  return one.length - other.length;
}

function above(last: Uint8Array): Uint8Array {
  const next = new Uint8Array(Math.max(4, last.length));

  next.set(last);

  for (let at = next.length - 1; at >= 0; at -= 1) {
    const byte = next[at] ?? 0;

    if (byte < 255) {
      next[at] = byte + 1;

      return next;
    }

    next[at] = 0;
  }

  return last.length < orderBytes ? Uint8Array.of(...last, 0) : last;
}

function lastIn({ objects, list }: Picture, lastOrder?: () => Uint8Array | undefined): Uint8Array {
  let last = lastOrder?.();

  if (!lastOrder) {
    for (const { place } of objects.values()) {
      if (!last || compareKeys(place.order, last) > 0) {
        last = place.order;
      }
    }
  }

  for (const item of list) {
    if (item.state !== "waiting" || item.work.kind !== "changes") {
      continue;
    }

    for (const { kind } of item.work.changes) {
      if (kind.case === "create" && (!last || compareKeys(kind.value.place.order, last) > 0)) {
        last = kind.value.place.order;
      }
    }
  }

  return last ?? Uint8Array.of(0x80);
}

/** One edit. Its first stroke goes above all earlier ones, including those still waiting for the device. */
export function strokeOrders(picture: () => Picture, lastOrder?: () => Uint8Array | undefined) {
  let last: Uint8Array | undefined;

  return () => {
    last = above(last ?? lastIn(picture(), lastOrder));

    return last;
  };
}

/** Only for changes set aside before the first welcome. An edit already on the device keeps its keys. */
export function placeStrokes(
  changes: ReadonlyArray<Change>,
  next: () => Uint8Array,
): Array<Change> {
  return changes.map((change): Change => {
    const { kind } = change;

    if (kind.case !== "create") {
      return change;
    }

    const place = { ...kind.value.place, order: next() };

    return { ...change, kind: { case: "create", value: { ...kind.value, place } } };
  });
}
