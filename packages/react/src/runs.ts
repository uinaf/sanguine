import type { LiveCanvas, Run, WriteResult } from "@sanguine.build/client/inside";
import type { AnyCanvas } from "@sanguine.build/core/define";

import { useAround, useOpen, useRead } from "./hooks.ts";

export type AgentRun<C extends AnyCanvas = AnyCanvas> = Run<C> & {
  /** Ends it for good. What it has saved stays. */
  readonly stop: () => Promise<WriteResult>;
  /** Puts back what nobody else changed later, and ends it. Nobody can take an undo back. */
  readonly undo: () => Promise<WriteResult>;
};

/** Every run, newest first. After a restore, use the new callbacks even if the numbers match. */
export function useAgentRuns<C extends AnyCanvas>(canvas: C): ReadonlyArray<AgentRun<C>> {
  const open = useOpen(canvas);
  const { stop, undo } = open;

  return useRead(open, open.runs).map((run) => ({
    ...run,
    stop: () => stop(run.number),
    undo: () => undo(run.number),
  }));
}

/** Who this page is for the server, or null until the server has said it. */
export function useYou(): ReturnType<LiveCanvas<AnyCanvas>["you"]> {
  const open = useAround();

  return useRead(open, open.you);
}
