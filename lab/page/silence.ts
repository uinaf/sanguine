import { openPage, type Page, type PagePicture } from "@sanguine.build/client/page";

type Heard = Pick<PagePicture, "connection" | "you">;

/** Tells after each change if an attempt to connect has failed and no server has answered yet. */
export function newSilence(): (heard: Heard) => boolean {
  let hasFailed = false;

  return ({ connection, you }) => {
    hasFailed ||= connection === "offline";

    return hasFailed && you === undefined;
  };
}

export type Opened = {
  readonly client: Page;
  /** Since the page opened, an attempt to connect has failed, and no server has answered. */
  readonly isSilent: () => boolean;
};

/** Opens the canvas and draws it once in each frame that follows a change. */
export async function openDrawn(
  tab: Parameters<typeof openPage>[0],
  draw: () => void,
): Promise<Opened> {
  const listen = newSilence();

  const now: { client: Page | undefined; isSilent: boolean } = {
    client: undefined,
    isSilent: false,
  };

  const hear = () => {
    if (now.client !== undefined) {
      now.isSilent = listen(now.client.picture());
    }
  };

  const client = await openPage(tab, () => {
    hear();
    requestAnimationFrame(draw);
  });

  now.client = client;
  hear();

  return { client, isSilent: () => now.isSilent };
}
