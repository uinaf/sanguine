import { createHash } from "node:crypto";

import type { Run } from "@sanguine.build/client/inside";
import type { AnyCanvas } from "@sanguine.build/core/define";

const short = (parts: ReadonlyArray<string | number>, length: number): string =>
  createHash("sha256").update(JSON.stringify(parts)).digest("hex").slice(0, length);

type Runs = ReadonlyArray<Run<AnyCanvas>>;

export type Who = { readonly agent: string; readonly person: string };

export type Stop = { readonly position: number; readonly at: number };

/** The last Stop. An undo of a run that was still open counts as one (S13). */
export function lastStop(runs: Runs, wasOver: (run: Run<AnyCanvas>) => boolean): Stop | undefined {
  const stops = runs.flatMap((run): ReadonlyArray<Stop> => {
    const { state } = run;

    if (state.case === "undone") {
      return wasOver(run) ? [] : [state];
    }

    const isStop =
      state.case === "ended" && state.reason === "stopped" && state.by.agent === undefined;

    return isStop ? [state] : [];
  });

  return stops.toSorted((one, other) => other.position - one.position)[0];
}

/**
 * What an agent has to send to go on after this Stop. It counts for one canvas, person and agent. A restore
 * repeats positions and gives a new history id (P10), so there the name of an older Stop fits no newer one.
 * A file that somebody copied back by hand keeps its history id. The time then tells most Stops apart, but
 * it is no identity.
 */
export const nameStop = (
  { canvas, history, agent, person }: Who & { readonly canvas: string; readonly history: string },
  { position, at }: Stop,
): string => short([canvas, history, agent, person, position, at], 16);

/**
 * What an agent calls its run. After a restore another run can have its number, but not its history id. As
 * for a Stop, the time promises nothing after a copy by hand.
 */
export const nameRun = (
  history: string,
  { number, startedAt }: Pick<Run<AnyCanvas>, "number" | "startedAt">,
): string => `${number}-${short([history, startedAt], 8)}`;

export const runsOf = (runs: Runs, { agent, person }: Who): Runs =>
  runs.filter((run) => run.agent === agent && run.person === person);
