import type { Field, PeerDrag, SavedEdit } from "@sanguine.build/proto/v1";

import type { Client, Clock } from "../client.ts";
import { withOwnSignals } from "../clock.ts";
import type { Point } from "../editor/ink.ts";
import { objectIn } from "../ledger.ts";
import { drags, presence } from "./limits.ts";

type Place = { by: Point; nextEdit: number; until?: number };

type Moving = { ids: ReadonlyArray<string>; by: Point };

const parts = 64;

const fits = (n: number): boolean => Number.isFinite(n) && Math.abs(n) <= presence.maxCoordinate;

const field = (name: string, n: number): Field => ({
  name,
  value: { kind: { case: "whole", value: Math.round(n * parts) } },
});

function lengthOf(part: Field | undefined, name: string): number {
  const value = part?.value.kind;

  return part?.name === name && value?.case === "whole" ? value.value / parts : Number.NaN;
}

/** W9. A displacement never goes into the mark. The last person to move it is the one we show. */
export function newDrags(clock: Clock, hasInk: (id: string) => boolean, send: Client["drag"]) {
  const { sleep } = withOwnSignals(clock);
  const places = new Map<string, Map<string, Place>>();
  let count = 0;
  let hasDrop = false;
  let started = false;
  let ending = false;
  let shown: ReadonlyMap<string, Point> = new Map();
  let pending: Moving | undefined;
  let moving: AbortController | undefined;

  function show(id: string, who: Map<string, Place>): boolean {
    const by = [...who.values()].at(-1)?.by;
    const was = shown.get(id);

    if (by?.x === was?.x && by?.y === was?.y) {
      return false;
    }

    const next = new Map(shown);

    if (by) {
      next.set(id, by);
    } else {
      next.delete(id);
    }

    shown = next;

    return true;
  }

  function remove(id: string, who: Map<string, Place>, client: string): boolean {
    if (!who.delete(client)) {
      return false;
    }

    count -= 1;

    if (!who.size) {
      places.delete(id);
    }

    return show(id, who);
  }

  function hear({ clientId, drag: { objectId: id, fields, nextEdit } }: PeerDrag): boolean {
    const who = places.get(id) ?? new Map<string, Place>();

    if (fields.length === 0) {
      return remove(id, who, clientId);
    }

    const x = lengthOf(fields[0], "dx");
    const y = lengthOf(fields[1], "dy");

    if (fields.length !== 2 || !fits(x) || !fits(y) || !hasInk(id)) {
      return false;
    }

    if (!who.delete(clientId)) {
      if (count >= drags.places) {
        return false;
      }

      count += 1;
    }

    who.set(clientId, { by: { x, y }, nextEdit });
    places.set(id, who);

    return show(id, who);
  }

  function saved({ changes, clientId, number }: SavedEdit, position: number): void {
    if (!count) {
      return;
    }

    for (const change of changes) {
      const place = places.get(objectIn(change))?.get(clientId);

      if (place && number >= place.nextEdit) {
        place.until ??= position;
        hasDrop = true;
      }
    }
  }

  function reconcile(position: number, changed: boolean): void {
    if (!hasDrop && !changed) {
      return;
    }

    hasDrop = false;

    for (const [id, who] of places) {
      const gone = changed && !hasInk(id);

      for (const [client, { until }] of who) {
        if (gone || (until !== undefined && position >= until)) {
          remove(id, who, client);
        } else if (until !== undefined) {
          hasDrop = true;
        }
      }
    }
  }

  function clear(): boolean {
    if (!count) {
      return false;
    }

    places.clear();
    count = 0;
    hasDrop = false;
    shown = new Map();

    return true;
  }

  function stop(): void {
    started = false;
    moving?.abort();
    moving = undefined;
    pending = undefined;
  }

  async function relay(signal: AbortSignal): Promise<void> {
    while (!signal.aborted && pending) {
      const { ids, by } = pending;

      pending = undefined;
      await send(ids, [field("dx", by.x), field("dy", by.y)], signal);

      if (!signal.aborted) {
        await sleep(drags.sampleMs, signal);
      }
    }

    if (!signal.aborted) {
      moving = undefined;
    }
  }

  function start(): void {
    if (pending && !moving && !ending) {
      moving = new AbortController();
      void relay(moving.signal);
    }
  }

  async function end(): Promise<void> {
    ending = true;
    await send([], []);
    ending = false;
    start();
  }

  function move(ids: ReadonlyArray<string>, by: Point | null): void {
    if (
      !by ||
      !fits(by.x) ||
      !fits(by.y) ||
      !ids.length ||
      ids.length > drags.selection ||
      !ids.every(hasInk)
    ) {
      if (started) {
        stop();

        if (!ending) {
          void end();
        }
      }

      return;
    }

    started = true;
    pending = { ids: [...ids], by: { ...by } };
    start();
  }

  return { hear, saved, clear, stop, move, reconcile, shown: () => shown };
}
