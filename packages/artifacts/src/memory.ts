import { memory as limits } from "./budget.ts";

export type Slot = { readonly tag: "slot"; readonly release: () => void };

export type Memory = {
  /** In the order of the calls, so a large save is not passed for ever by small ones. */
  readonly take: (
    bytes: number,
    stopped: AbortSignal,
  ) => Promise<Slot | { readonly tag: "busy" } | { readonly tag: "stopped" }>;
};

type Waiting = { readonly bytes: number; readonly enter: () => void };

/** One for each process. A save takes its slot before it reads any byte of a file. */
export function openMemory(): Memory {
  const line: Array<Waiting> = [];
  let used = 0;

  function admit(): void {
    for (
      let next = line[0];
      next !== undefined && used + next.bytes <= limits.bytes;
      next = line[0]
    ) {
      line.shift();
      used += next.bytes;
      next.enter();
    }
  }

  function slotOf(bytes: number): Slot {
    let isHeld = true;

    return {
      tag: "slot",
      release: () => {
        if (isHeld) {
          isHeld = false;
          used -= bytes;
          admit();
        }
      },
    };
  }

  return {
    take: async (bytes, stopped) => {
      if (bytes > limits.bytes) {
        throw new Error(`a save of ${bytes} bytes never fits into ${limits.bytes}`);
      }

      if (stopped.aborted) {
        return { tag: "stopped" };
      }

      if (line.length === 0 && used + bytes <= limits.bytes) {
        used += bytes;

        return slotOf(bytes);
      }

      if (line.length >= limits.waiting) {
        return { tag: "busy" };
      }

      const { promise, resolve } = Promise.withResolvers<"entered" | "stopped">();
      const waiting = { bytes, enter: () => resolve("entered") };

      const leave = (): void => {
        const place = line.indexOf(waiting);

        if (place !== -1) {
          line.splice(place, 1);
          resolve("stopped");
          admit();
        }
      };

      line.push(waiting);
      stopped.addEventListener("abort", leave);

      const how = await promise;

      stopped.removeEventListener("abort", leave);

      return how === "entered" ? slotOf(bytes) : { tag: "stopped" };
    },
  };
}
