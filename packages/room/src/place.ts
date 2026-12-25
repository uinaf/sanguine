export type Place = {
  /**
   * Waits until this canvas has the place, and gives what lets go of it. The one that waits longest is
   * next. After a stop it gives nothing, and the place goes on at once.
   */
  readonly take: (stopped: AbortSignal) => Promise<(() => void) | undefined>;
};

/** One place for all canvases of a server. */
export function newPlace(): Place {
  const waiting = new Set<() => void>();
  let isTaken = false;

  const next = () => {
    const [first] = waiting;

    isTaken = first !== undefined;

    if (first !== undefined) {
      waiting.delete(first);
      first();
    }
  };

  return {
    take: async (stopped) => {
      if (stopped.aborted) {
        return undefined;
      }

      const over = new AbortController();

      const letGo = () => {
        if (!over.signal.aborted) {
          over.abort();
          stopped.removeEventListener("abort", letGo);
          next();
        }
      };

      if (isTaken) {
        const { promise, resolve } = Promise.withResolvers<boolean>();

        const enter = () => {
          resolve(true);
        };

        const leave = () => {
          waiting.delete(enter);
          resolve(false);
        };

        waiting.add(enter);
        stopped.addEventListener("abort", leave, { once: true });

        const isMine = await promise;

        stopped.removeEventListener("abort", leave);

        if (!isMine) {
          return undefined;
        }

        if (stopped.aborted) {
          letGo();

          return undefined;
        }
      }

      isTaken = true;
      stopped.addEventListener("abort", letGo, { once: true });

      return letGo;
    },
  };
}
