import { setbacks } from "./budget.ts";
import type { Clock } from "./clock.ts";
import { Broken } from "./sending.ts";

type Heard = { readonly times: ReadonlyArray<number>; readonly toldAt: number };

/** `history` is the one in which the room had claimed the canvas. */
export type Setbacks = (canvas: string, history: string) => void;

/**
 * One `restored` is what a restore looks like, and the next claim names the present history. More and
 * more of them mean that two copies of the database answer in turn (J10, J11). This has no timer,
 * because a timer would keep a host awake.
 */
export function countSetbacks(
  { now }: Pick<Clock, "now">,
  report: (canvas: string, error: Error) => void,
): Setbacks {
  const heard = new Map<string, Heard>();

  return (canvas, history) => {
    const at = now();

    const isRecent = (time: number): boolean => time <= at && at - time < setbacks.withinMs;

    for (const [name, { times }] of heard) {
      if (times.some(isRecent)) {
        break;
      }

      heard.delete(name);
    }

    const { times = [], toldAt = -Infinity } = heard.get(canvas) ?? {};
    const all = [...times.filter(isRecent), at].slice(-setbacks.times);
    const mustTell = all.length === setbacks.times && !isRecent(toldAt);

    heard.delete(canvas);
    heard.set(canvas, { times: all, toldAt: mustTell ? at : toldAt });

    if (mustTell) {
      report(
        canvas,
        new Broken(
          `the canvas "${canvas}" was set back ${setbacks.times} times in ${setbacks.withinMs / 1000} seconds, the last time from the history "${history}". Maybe two copies of the database answer (J11)`,
        ),
      );
    }
  };
}
