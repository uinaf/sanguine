import { unusedMs } from "./budget.ts";
import { type Clock, later } from "./clock.ts";

type Parts = {
  readonly clock: Clock;
  readonly stopped: AbortSignal;
  /** Work that must end first. Then the room looks again after the same time. */
  readonly isBusy: () => boolean;
  readonly end: () => void;
};

export type Unused = {
  /** Nobody is connected now. The time starts, also when it ran already. */
  readonly begins: () => void;
  readonly isOver: () => void;
};

/** Ends a room once nobody has used it for a while. With somebody there, it has no timer. */
export function whenUnused({ clock, stopped, isBusy, end }: Parts): Unused {
  let forget = () => {};

  const begins = (): void => {
    forget();

    if (!stopped.aborted) {
      forget = later(clock, unusedMs, () => {
        if (isBusy()) {
          begins();
        } else {
          end();
        }
      });
    }
  };

  stopped.addEventListener(
    "abort",
    () => {
      forget();
    },
    { once: true },
  );

  return {
    begins,
    isOver: () => {
      forget();
    },
  };
}
