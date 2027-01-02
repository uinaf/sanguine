import { ReconnectReason } from "@sanguine.build/proto/v1";

import { lobby as lobbyLimits, seats } from "./limits.ts";
import type { ServerSocket } from "./platform.ts";
import { type End, openSeat, type SeatOptions, turnAway } from "./seat.ts";

type Hold = { readonly key: string; readonly until: number };

type Place = { readonly writer: string; readonly close?: () => void; holds: ReadonlyArray<Hold> };

type Stream = { readonly id?: string | undefined; close?: () => void; isDoubted?: boolean };

type Cursor = { readonly writer: string; readonly stream: Stream };

type Rest = Pick<SeatOptions, "page" | "read" | "openRoom" | "report">;

const count = (all: Iterable<{ readonly writer: string }>, writer: string): number =>
  [...all].filter((each) => each.writer === writer).length;

/**
 * Who has a place. A page takes one with a good pass, and not before. When its network breaks, the
 * place waits `seats.heldMs` for that page, and it counts as taken. When the page says goodbye, the
 * place is free at once. The cursors of a person end with their last connection to the room, so nobody
 * is shown who is gone. Nothing here has a timer: a hold that has run out is gone when somebody asks.
 */
export function openDoor() {
  const places = new Map<string, Place>();
  const lobby = new Map<ServerSocket, { readonly writer: string; readonly isOwn: boolean }>();
  const cursors = new Map<Stream, Cursor>();
  let isReplacing = false;

  function forgetOld(): void {
    const now = Date.now();

    for (const [key, { close, holds }] of places) {
      if (close === undefined && (holds[0]?.until ?? 0) <= now) {
        places.delete(key);
      }
    }
  }

  const placesOf = (writer: string): number => count(places.values(), writer);
  const cursorsOf = (writer: string): number => count(cursors.values(), writer);

  const isFull = (writer: string): boolean =>
    places.size >= seats.most || placesOf(writer) >= seats.eachProfile;

  function waitingOf(writer: string): readonly [string, Place] | undefined {
    return [...places]
      .filter(([, each]) => each.writer === writer && each.close === undefined)
      .toSorted(
        ([, one], [, other]) => (one.holds[0]?.until ?? 0) - (other.holds[0]?.until ?? 0),
      )[0];
  }

  function wait(writer: string, all: ReadonlyArray<Hold>): void {
    const now = Date.now();

    for (const hold of all) {
      const own = places.get(hold.key);

      if (own !== undefined) {
        own.holds = [...own.holds.filter(({ key }) => key !== hold.key), hold];
      }
    }

    const holds = all
      .filter(({ key, until }) => until > now && !places.has(key))
      .toSorted((one, other) => other.until - one.until)
      .slice(0, seats.eachProfile);

    const [last] = holds;

    if (last !== undefined) {
      places.set(last.key, { writer, holds });
    }
  }

  function forgetPage(key: string): void {
    for (const place of places.values()) {
      place.holds = place.holds.filter((hold) => hold.key !== key);
    }
  }

  function doubtCursors(writer: string): void {
    for (const { writer: its, stream } of cursors.values()) {
      if (its === writer && stream.id === undefined) {
        stream.isDoubted = true;
      }
    }
  }

  function endCursors(writer: string): void {
    for (const { stream } of [...cursors.values()].filter((each) => each.writer === writer)) {
      stream.close?.();
    }
  }

  function take(writer: string, page: string, close: () => void): ((end: End) => void) | undefined {
    forgetOld();

    const key = `${writer} ${page}`;
    const older = places.get(key)?.close;

    if (older !== undefined) {
      isReplacing = true;
      older();
      isReplacing = false;
      doubtCursors(writer);
    }

    let before = places.get(key);

    if (before === undefined && isFull(writer)) {
      const waiting = waitingOf(writer);

      if (waiting === undefined) {
        return undefined;
      }

      places.delete(waiting[0]);
      [, before] = waiting;
    }

    const place: Place = { writer, close, holds: before?.holds ?? [] };

    places.set(key, place);

    return (end) => {
      places.delete(key);

      let { holds } = place;

      if (end !== "failed") {
        forgetPage(key);
        holds = holds.filter((hold) => hold.key !== key);
      }

      if (end === "lost") {
        holds = [{ key, until: Date.now() + seats.heldMs }, ...holds];
      }

      wait(writer, holds);

      if (
        !isReplacing &&
        ![...places.values()].some((each) => each.writer === writer && each.close)
      ) {
        endCursors(writer);
      }
    };
  }

  function mayKnock(writer: string): { readonly isOwn: boolean } | undefined {
    const own = placesOf(writer);
    const knocking = count(lobby.values(), writer);

    if (knocking < own) {
      return { isOwn: true };
    }

    const others = [...lobby.values()].filter(({ isOwn }) => !isOwn).length;
    const isCrowded = others >= lobbyLimits.most || knocking >= lobbyLimits.eachProfile;

    return isCrowded || (own === 0 && isFull(writer)) ? undefined : { isOwn: false };
  }

  return {
    writers(): ReadonlyArray<string> {
      forgetOld();

      return [...new Set([...places.values()].map(({ writer }) => writer))];
    },
    hasPeople(): boolean {
      forgetOld();

      return places.size > 0 || cursors.size > 0;
    },
    knock(writer: string, { page, ...rest }: Rest): void {
      forgetOld();

      const knocking = mayKnock(writer);

      if (knocking === undefined) {
        turnAway(page, ReconnectReason.full);

        return;
      }

      let release: ((end: End) => void) | undefined;

      lobby.set(page, { writer, ...knocking });
      openSeat({
        ...{ page, ...rest },
        take: (id, close) => {
          release = take(writer, id, close);
          lobby.delete(page);

          return release !== undefined;
        },
        over: (end) => {
          lobby.delete(page);
          release?.(end);
        },
      });
    },
    endCursors,
    endPlaces(writer: string): void {
      for (const place of [...places.values()].filter((each) => each.writer === writer)) {
        place.close?.();
      }
    },
    show(writer: string, stream: Stream): (() => void) | undefined {
      forgetOld();

      const old =
        stream.id === undefined
          ? undefined
          : [...cursors.values()].find(
              (each) => each.writer === writer && each.stream.id === stream.id,
            );

      if (old) {
        old.stream.close?.();
      } else if (cursorsOf(writer) < placesOf(writer)) {
        if (cursors.size >= seats.most) {
          const extra = [...cursors.values()].findLast(
            (each) => cursorsOf(each.writer) > placesOf(each.writer),
          );

          extra?.stream.close?.();
        }
      } else {
        const everybody = new Set(
          [...places.values(), ...cursors.values()].map((one) => one.writer),
        );

        const claimed = [...everybody].reduce(
          (all, each) => all + Math.max(cursorsOf(each), placesOf(each)),
          0,
        );

        if (claimed >= seats.most || cursorsOf(writer) >= seats.eachProfile) {
          const doubted = [...cursors.values()].find(
            (each) => each.writer === writer && each.stream.isDoubted === true,
          );

          if (stream.id !== undefined || doubted === undefined) {
            return undefined;
          }

          doubted.stream.close?.();
        }
      }

      cursors.set(stream, { writer, stream });

      return () => {
        cursors.delete(stream);
      };
    },
  };
}
