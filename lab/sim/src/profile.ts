import type { ClosedRecord, Kept } from "@sanguine.build/client";

import type { Browser, Opened, Records } from "./browser.ts";
import type { Judge } from "./judge.ts";
import type { Stage } from "./stage.ts";

/** A record on the device, and the way to it. */
export type Drawer = Pick<Opened, "name" | "device">;

/** What the pages of one browser share: its records, and what goes wrong with its device. */
export type Profile = {
  readonly records: () => Records;
  readonly open: () => Promise<Opened>;
  /** The page is gone. `forGood`: its tab too. */
  readonly close: (forGood: boolean) => void;
  /** Gives false when the device is full. `other` is the record of the closed tab in `closed`. */
  readonly keep: (
    own: Drawer,
    next: Kept,
    closed?: ClosedRecord,
    other?: Drawer,
  ) => Promise<boolean>;
  /** How long the next write takes. */
  readonly writeMs: () => number;
  readonly fill: (times: number, stays: boolean) => void;
  readonly fillOnce: () => void;
  readonly makeRoom: () => void;
  readonly slowDown: (ms: number, until: number) => void;
  /** The device is an older copy of itself again. */
  readonly goBack: (copy: Records) => Promise<void>;
  /** The device is a copy of that one now. */
  readonly become: (of: number, copy: Records) => Promise<void>;
  /** No more faults, except that a device which stays full is still full. */
  readonly calmDown: () => void;
};

export type Setting = {
  readonly stage: Stage;
  readonly browser: Browser;
  readonly judge: Judge;
};

/** What the device has after a write. */
export function recordsAfter(
  records: Records,
  name: string,
  next: Kept,
  closed?: ClosedRecord,
): Records {
  const after = new Map(records).set(name, next);

  if (closed?.kept !== undefined) {
    after.set(closed.name, closed.kept);
  } else if (closed !== undefined) {
    after.delete(closed.name);
  }

  return after;
}

export function newProfile(number: number, { stage, browser, judge }: Setting): Profile {
  let records: Records = new Map();
  let isFull = 0;
  let slow = { ms: 0, until: 0 };

  async function read({ name, device }: Drawer): Promise<void> {
    const next = new Map(records);
    const kept = await device.load();

    if (kept === undefined) {
      next.delete(name);
    } else {
      next.set(name, kept);
    }

    records = next;
  }

  return {
    records: () => records,
    open: async () => {
      const opened = await browser.open();

      await read(opened);

      return opened;
    },
    close: browser.close,
    keep: async (own, next, closed, other) => {
      if (isFull > 0) {
        isFull -= 1;
        stage.saw(isFull === Infinity ? "device stays full" : "device full");

        return false;
      }

      await own.device.keep(next, closed);

      for (const drawer of other === undefined ? [own] : [own, other]) {
        await read(drawer);
      }

      judge.keeps(number, structuredClone(records));

      return true;
    },
    writeMs: () => {
      if (slow.until <= stage.now()) {
        return stage.delay("device");
      }

      stage.saw("device slow");

      return slow.ms;
    },
    fill: (times, stays) => {
      isFull = stays ? Infinity : times;
    },
    fillOnce: () => {
      isFull += 1;
    },
    makeRoom: () => {
      isFull = 0;
    },
    slowDown: (ms, until) => {
      slow = { ms, until };
    },
    goBack: async (copy) => {
      const isOlder = [...copy.values()].some(({ clientId, nextNumber }) =>
        [...records.values()].some(
          (each) => each.clientId === clientId && each.nextNumber > nextNumber,
        ),
      );

      await browser.goBack(copy);
      records = copy;
      judge.goesBack(number, structuredClone(copy));
      stage.saw(isOlder ? "device went back to older numbers" : "device went back");
    },
    become: async (of, copy) => {
      await browser.goBack(copy);
      records = copy;
      judge.copies(number, of, structuredClone(copy));
      stage.saw(
        [...copy.values()].some(({ edits }) => edits.length > 0)
          ? "device copied with open edits"
          : "device copied",
      );
    },
    calmDown: () => {
      isFull = isFull === Infinity ? isFull : 0;
      slow = { ms: 0, until: 0 };
    },
  };
}
