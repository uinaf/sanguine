import type { PagePicture } from "@sanguine.build/client/page";

type Heard = Pick<PagePicture, "connection" | "you">;

/** Tells after each change if an attempt to connect has failed and no server has answered yet. */
export function newSilence(): (heard: Heard) => boolean {
  let hasFailed = false;

  return ({ connection, you }) => {
    hasFailed ||= connection === "offline";

    return hasFailed && you === undefined;
  };
}
