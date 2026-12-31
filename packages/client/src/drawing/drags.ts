import type { Field, PeerDrag, SavedEdit } from "@sanguine.build/proto/v1";

import type { Client, Clock } from "../client.ts";
import { withOwnSignals } from "../clock.ts";
import type { Point } from "../editor/ink.ts";
import { objectIn } from "../ledger.ts";
import { drags, presence } from "./limits.ts";

type Place = { by: Point; nextEdit: number; until?: number };

type Moving = { ids: ReadonlyArray<string>; by: Point };

type Waiting = { readonly ids: ReadonlySet<string> };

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
  const dropping = new Map<string, Waiting>();
  let count = 0;
  let hasDrop = false;
  let latest: Moving | undefined;
  let ending = false;
  let shown = new Map<string, Point>();
  let shared = false;
  let pending: Moving | undefined;
  let moving: AbortController | undefined;

  function show(id: string, who: Map<string, Place>): boolean {
    const by = [...who.values()].at(-1)?.by;
    const was = shown.get(id);

    if (by?.x === was?.x && by?.y === was?.y) {
      return false;
    }

    if (shared) {
      shown = new Map(shown);
      shared = false;
    }

    if (by) {
      shown.set(id, by);
    } else {
      shown.delete(id);
    }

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

  function put(id: string, clientId: string, place: Place): boolean {
    const who = places.get(id) ?? new Map<string, Place>();

    if (!who.delete(clientId)) {
      count += 1;
    }

    who.set(clientId, place);
    places.set(id, who);

    return show(id, who);
  }

  function hear({ clientId, drag: { objectId, more, fields, nextEdit } }: PeerDrag): boolean {
    const ids = new Set([objectId, ...(more?.objectIds ?? [])]);
    let isChanged = false;

    if (fields.length === 0) {
      for (const id of ids) {
        const who = places.get(id);

        isChanged = (who !== undefined && remove(id, who, clientId)) || isChanged;
      }

      return isChanged;
    }

    const x = lengthOf(fields[0], "dx");
    const y = lengthOf(fields[1], "dy");
    const inked = [...ids].filter(hasInk);
    const added = inked.filter((id) => places.get(id)?.has(clientId) !== true).length;

    if (fields.length !== 2 || !fits(x) || !fits(y) || count + added > drags.places) {
      return false;
    }

    for (const id of inked) {
      isChanged = put(id, clientId, { by: { x, y }, nextEdit }) || isChanged;
    }

    return isChanged;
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
    shared = false;

    return true;
  }

  function stop(): void {
    latest = undefined;
    moving?.abort();
    moving = undefined;
    pending = undefined;
  }

  async function relay(signal: AbortSignal): Promise<void> {
    while (!signal.aborted && pending) {
      const { ids, by } = pending;

      pending = undefined;

      const before = dropping.size ? new Map(dropping) : undefined;
      const fields = [field("dx", by.x), field("dy", by.y)];
      const sent = await send(ids, fields, signal, before && new Set(before.keys()));

      if (sent && before) {
        for (const id of ids) {
          if (dropping.get(id) === before.get(id)) {
            dropping.delete(id);
          }
        }
      }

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
    await send([], [], undefined, new Set(dropping.keys()));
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
      if (latest) {
        stop();

        if (!ending) {
          void end();
        }
      }

      return;
    }

    latest = { ids: [...ids], by: { ...by } };
    pending = latest;
    start();
  }

  function dropLater(change: Waiting): void {
    if (latest) {
      for (const id of change.ids) {
        if (!dropping.has(id)) {
          dropping.set(id, change);
        }
      }
    }
  }

  function goOn(change: Waiting, isStarted: boolean): void {
    let released = isStarted && latest?.ids.some((id) => change.ids.has(id)) === true;

    for (const id of change.ids) {
      if (dropping.get(id) === change) {
        dropping.delete(id);
        released = true;
      }
    }

    if (!released) {
      return;
    }

    if (latest) {
      pending ??= latest;
      start();
    } else {
      void end();
    }
  }

  function snapshot(): ReadonlyMap<string, Point> {
    shared = true;

    return shown;
  }

  return { hear, saved, clear, stop, move, dropLater, goOn, reconcile, shown: snapshot };
}
