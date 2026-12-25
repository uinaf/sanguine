import type { PagePicture } from "@sanguine.build/client/page";

type Paused = Pick<PagePicture, "isPaused" | "isClosedTabPaused">;

export function pauseIn({ isPaused, isClosedTabPaused }: Paused): string {
  if (isPaused) {
    return isClosedTabPaused
      ? ". Your changes and those of a closed tab wait for a minute"
      : ". Your changes wait for a minute";
  }

  return isClosedTabPaused ? ". The changes of a closed tab wait for a minute" : "";
}
