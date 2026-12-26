import type { Hold as Asked, HoldGranted } from "@sanguine.build/proto/v1";

import { holdObjects, renewMs } from "./budget.ts";
import type { Clock } from "./client.ts";

/** What a person has in the hand. No agent changes it while `isGranted`. */
export type Hold = {
  /** False until the server has said it, and as soon as nobody can be sure of it any more. */
  readonly isGranted: () => boolean;
  /** Call it after the last edit. Agents still wait until the server has decided that edit (H11). */
  readonly letGo: () => void;
};

type Parts = {
  readonly clock: Clock;
  readonly stopped: AbortSignal;
  readonly send: (asked: Asked) => void;
  readonly newestEdit: () => Promise<number>;
  readonly openEdits: () => ReadonlyArray<number>;
  readonly announce: () => void;
  readonly watchSight?: ((hear: (isInSight: boolean) => void) => () => void) | undefined;
};

type Release = { after: number | undefined };

type Grab = {
  readonly objectIds: ReadonlyArray<string>;
  number: number | undefined;
  asked: Array<number>;
  until: number;
  release: Release | undefined;
  isOver: boolean;
};

export type Holds = {
  readonly hold: (objectIds: ReadonlyArray<string>) => Hold;
  /** The server has said welcome on a new connection. */
  readonly began: () => void;
  readonly ended: () => void;
  readonly granted: (granted: HoldGranted) => void;
  /** These edits have left on this connection. */
  readonly sent: (numbers: Iterable<number>) => void;
};

/**
 * A question that the server did not grant gets no answer (H4), and a late grant does not say which
 * question it is for. So each new try has a new number, and only a granted hold is renewed under its
 * own.
 */
export function newHolds(parts: Parts): Holds {
  const { clock, stopped, openEdits, newestEdit, announce } = parts;
  const grabs = new Set<Grab>();
  const sent = new Set<number>();
  let newest = 0;
  let isConnected = false;
  let isInSight = true;
  let isRenewing = false;

  const isGranted = ({ until, isOver }: Grab): boolean => !isOver && until > clock.now();

  function forget(grab: Grab): void {
    grab.number = undefined;
    grab.asked = [];
    grab.until = 0;
  }

  function endOnServer(grab: Grab): void {
    if (grab.number !== undefined && isConnected) {
      parts.send({ grab: grab.number, objectIds: [], over: true });
    }

    forget(grab);
  }

  function ask(grab: Grab): void {
    const now = clock.now();

    if (grab.until <= now) {
      endOnServer(grab);
    }

    if (!isConnected) {
      return;
    }

    grab.number ??= newest += 1;
    grab.asked.push(now);
    parts.send({ grab: grab.number, objectIds: [...grab.objectIds], over: false });
  }

  function finish(grab: Grab): void {
    endOnServer(grab);
    grab.release = undefined;

    if (grab.isOver) {
      grabs.delete(grab);
    }

    if (!stopped.aborted) {
      announce();
    }
  }

  function finishReady(): void {
    const waiting = openEdits().filter((number) => !sent.has(number));

    for (const grab of grabs) {
      const after = grab.release?.after;

      if (after !== undefined && waiting.every((number) => number > after)) {
        finish(grab);
      }
    }
  }

  async function release(grab: Grab): Promise<void> {
    if (grab.number === undefined) {
      finish(grab);

      return;
    }

    const own: Release = { after: undefined };

    grab.release = own;
    own.after = await newestEdit();
    finishReady();
  }

  function renewAll(): void {
    finishReady();

    for (const grab of grabs) {
      if (grab.release === undefined ? isInSight : grab.until > clock.now()) {
        ask(grab);
      }
    }

    announce();
  }

  async function renew(): Promise<void> {
    if (isRenewing) {
      return;
    }

    isRenewing = true;

    while (grabs.size > 0 && !stopped.aborted) {
      await clock.sleep(renewMs, stopped);

      if (!stopped.aborted) {
        renewAll();
      }
    }

    isRenewing = false;
  }

  const stopWatching = parts.watchSight?.((isNow) => {
    if (isNow === isInSight) {
      return;
    }

    isInSight = isNow;

    for (const grab of grabs) {
      if (grab.isOver) {
        continue;
      }

      if (isNow) {
        grab.release = undefined;
        ask(grab);
      } else {
        void release(grab);
      }
    }

    announce();
  });

  stopped.addEventListener("abort", () => stopWatching?.(), { once: true });

  return {
    hold: (objectIds) => {
      const unique = [...new Set(objectIds)];

      const grab: Grab = {
        ...{ objectIds: unique, number: undefined, asked: [], until: 0 },
        ...{ release: undefined, isOver: false },
      };

      if (unique.length > 0 && unique.length <= holdObjects && !stopped.aborted) {
        grabs.add(grab);

        if (isInSight) {
          ask(grab);
        }

        void renew();
      }

      return {
        isGranted: () => isGranted(grab),
        letGo: () => {
          if (!grab.isOver) {
            grab.isOver = true;
            void release(grab);
            announce();
          }
        },
      };
    },
    began: () => {
      isConnected = true;

      for (const grab of grabs) {
        if (isInSight) {
          ask(grab);
        }
      }
    },
    ended: () => {
      isConnected = false;
      sent.clear();

      for (const grab of grabs) {
        finish(grab);
      }
    },
    granted: ({ grab: number, lifeMs }) => {
      const grab = [...grabs].find((each) => each.number === number);
      const asked = grab?.asked.shift();

      if (grab !== undefined && asked !== undefined) {
        grab.until = Math.max(grab.until, asked + lifeMs);
        announce();
      }
    },
    sent: (numbers) => {
      for (const number of numbers) {
        sent.add(number);
      }

      finishReady();
    },
  };
}
