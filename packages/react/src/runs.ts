import type { LiveCanvas, Run, WriteResult } from "@sanguine.build/client/inside";
import type { AnyCanvas } from "@sanguine.build/core/define";

import { useAround, useOpen, useRead } from "./hooks.ts";

export type AgentRun<C extends AnyCanvas = AnyCanvas> = Run<C> & {
  /** Ends it for good. What it has saved stays. */
  readonly stop: () => Promise<WriteResult>;
  /** Puts back what nobody else changed later, and ends it. Nobody can take an undo back. */
  readonly undo: () => Promise<WriteResult>;
};

/** Every run of an agent on this canvas, newest first, also after a reload. */
export function useAgentRuns<C extends AnyCanvas>(canvas: C): ReadonlyArray<AgentRun<C>> {
  const open = useOpen(canvas);

  return useRead(open, open.runs).map((run) => ({
    ...run,
    stop: () => open.stop(run.number),
    undo: () => open.undo(run.number),
  }));
}

/** Who this page is for the server, or null until the server has said it. */
export function useYou(): ReturnType<LiveCanvas<AnyCanvas>["you"]> {
  const open = useAround();

  return useRead(open, open.you);
}
