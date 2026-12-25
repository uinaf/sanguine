import type { LiveCanvas, Unsaved } from "@sanguine.build/client/inside";
import type { AnyCanvas } from "@sanguine.build/core/define";

import { useAround, useRead } from "./hooks.ts";

type SendAgain = LiveCanvas<AnyCanvas>["sendAgain"];

export type UnsavedWork = Unsaved & {
  /** Forgets it. */
  readonly drop: () => Promise<void>;
  /** Saves it as a new edit. Show `next` first, because it can be saved already. */
  readonly sendAgain: () => ReturnType<SendAgain>;
};

/**
 * What was not saved and needs a person: refused changes, and what a closed tab left. It stays on
 * the list until the page drops it or sends it again.
 */
export function useUnsaved(): ReadonlyArray<UnsavedWork> {
  const open = useAround();

  return useRead(open, open.unsaved).map((each) => ({
    ...each,
    drop: () => open.drop(each.id),
    sendAgain: () => open.sendAgain(each.id),
  }));
}
