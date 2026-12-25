import type { LiveCanvas, Run, WriteResult } from "@sanguine.build/client/inside";
import type { AnyCanvas } from "@sanguine.build/core/define";

import { useAround, useOpen, useRead } from "./hooks.ts";

export type AgentRun<C extends AnyCanvas = AnyCanvas> = Run<C> & {
  /** False when it has ended, and while a stop or an undo of it waits. */
  readonly canStop: boolean;
  /**
   * False when it changed nothing or is undone, while a stop or an undo of it waits, and while changes
   * of a closed tab have to be saved first.
   */
  readonly canUndo: boolean;
  /** Ends it for good. What it has saved stays. */
  readonly stop: () => Promise<WriteResult>;
  /** Puts back what nobody else changed later, and ends it. Nobody can take an undo back. */
  readonly undo: () => Promise<WriteResult>;
};

/** Every run of an agent on this canvas, newest first, also after a reload. */
export function useAgentRuns<C extends AnyCanvas>(canvas: C): ReadonlyArray<AgentRun<C>> {
  const open = useOpen(canvas);
  const mayUndo = useRead(open, open.mayUndo);

  return useRead(open, open.runs).map((run) => {
    const { number, state, waiting, changedObjects } = run;
    const isUndone = state.case === "undone";

    return {
      ...run,
      canStop: state.case === "open" && waiting === null,
      canUndo: !isUndone && waiting === null && changedObjects > 0 && mayUndo === "yes",
      stop: () => open.stop(number),
      undo: () => open.undo(number),
    };
  });
}

/** Who this page is for the server, or null until the server has said it. */
export function useYou(): ReturnType<LiveCanvas<AnyCanvas>["you"]> {
  const open = useAround();

  return useRead(open, open.you);
}
