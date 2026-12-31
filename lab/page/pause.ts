import type { PagePicture } from "@sanguine.build/client/page";

export function loadProblem({ cannotLoad, list, hasMore }: PagePicture): string | undefined {
  if (!cannotLoad) {
    return undefined;
  }

  const waiting = list.filter((item) => item.state === "waiting");

  const warning = waiting.some((item) => item.step === "keeping")
    ? " Do not close this tab"
    : waiting.length > 0 || hasMore
      ? " Your changes wait on this device."
      : "";

  return `This page cannot show the canvas right now. A saved change stops it. It tries again by itself.${warning}`;
}

type Paused = Pick<PagePicture, "isPaused" | "isClosedTabPaused" | "whyLate">;

const late = {
  too_fast: "You write faster than this canvas can save. Your changes wait",
  server_quiet: "This canvas cannot save right now. Your changes wait",
  read_only: "This canvas can only be read right now. Your changes wait",
  storage_full:
    "The server has no space left. Your changes are kept on this device and are saved when there is space",
  needs_snapshot:
    "The server must first save a copy of this canvas. Your changes are kept on this device and are saved after that",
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

  return whyLate === null ? "" : `. ${late[whyLate]}`;
}
