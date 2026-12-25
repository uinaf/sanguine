import { closeMs } from "./budget.ts";

/** Ends the use of a canvas. The next one gets in when `written` has ended, whatever became of it. */
export type Leave = (written: Promise<void>) => Promise<void>;

const inTime = (ending: Promise<void>, id: string): Promise<void> =>
  new Promise((resolve, reject) => {
    const timer = setTimeout(() => {
      reject(new Error(`This page is still closing the canvas ${id}. Try again.`));
    }, closeMs);

    void ending.then(() => {
      clearTimeout(timer);
      resolve();
    });
  });

/** Lets one part of a page at a time use a canvas. */
export function newDoor(): (id: string) => Promise<Leave> {
  const inUse = new Set<string>();
  const endings = new Map<string, Promise<void>>();

  async function settle(id: string, written: Promise<void>): Promise<void> {
    await Promise.allSettled([written]);
    endings.delete(id);
  }

  return async (id) => {
    if (inUse.has(id)) {
      throw new Error(
        `This page has the canvas ${id} open already. Use that one, or close it first.`,
      );
    }

    inUse.add(id);

    try {
      await inTime(endings.get(id) ?? Promise.resolve(), id);
    } catch (error) {
      inUse.delete(id);
      throw error;
    }

    let ending: Promise<void> | undefined;

    return (written) => {
      if (ending === undefined) {
        ending = settle(id, written);
        endings.set(id, ending);
        inUse.delete(id);
      }

      return ending;
    };
  };
}
