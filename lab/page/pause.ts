import type { PagePicture } from "@sanguine.build/client/page";

type Paused = Pick<PagePicture, "isPaused" | "isClosedTabPaused" | "isSlowed">;

export function pauseIn({ isPaused, isClosedTabPaused, isSlowed }: Paused): string {
  if (isPaused) {
    return isClosedTabPaused
      ? ". Your changes and those of a closed tab wait for a minute"
      : ". Your changes wait for a minute";
  }

  if (isClosedTabPaused) {
    return ". The changes of a closed tab wait for a minute";
  }

  return isSlowed ? ". You write faster than this canvas can save. Your changes wait" : "";
}
