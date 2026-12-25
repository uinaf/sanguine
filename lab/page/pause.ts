import type { PagePicture } from "@sanguine.build/client/page";

type Paused = Pick<PagePicture, "isPaused" | "isClosedTabPaused" | "whyLate">;

const late = {
  too_fast: "You write faster than this canvas can save",
  server_quiet: "This canvas cannot save right now",
  read_only: "This canvas can only be read right now",
};

export function pauseIn({ isPaused, isClosedTabPaused, whyLate }: Paused): string {
  if (isPaused) {
    return isClosedTabPaused
      ? ". Your changes and those of a closed tab wait for a minute"
      : ". Your changes wait for a minute";
  }

  if (isClosedTabPaused) {
    return ". The changes of a closed tab wait for a minute";
  }

  return whyLate === null ? "" : `. ${late[whyLate]}. Your changes wait`;
}
