import type { Kept, Tab } from "@sanguine.build/client";
import type { Peer, Seat } from "@sanguine.build/room";

type Parts = Pick<Tab, "openCore" | "clock" | "report"> & {
  readonly join: (peer: Pick<Peer, "send" | "close">) => Seat;
};

/** A tab inside this process. It needs no socket, and what it has not saved ends with it. */
export function openInnerTab({ join, ...rest }: Parts): Tab {
  let kept: Kept | undefined;

  return {
    ...rest,
    random: Math.random,
    newName: () => crypto.getRandomValues(new Uint8Array(16)),
    device: {
      load: async () => kept,
      keep: async (next) => {
        kept = next;
      },
    },
    connect: ({ opened, received, closed }) => {
      const { receive, leave } = join({
        send: (message) => {
          queueMicrotask(() => {
            received(message);
          });
        },
        close: () => {
          queueMicrotask(closed);
        },
      });

      queueMicrotask(opened);

      return { send: receive, close: leave };
    },
    digest: async (content) =>
      new Uint8Array(await crypto.subtle.digest("SHA-256", new Uint8Array(content))),
  };
}
