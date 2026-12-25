import { once } from "node:events";
import { mkdtemp, rm } from "node:fs/promises";
import { connect, createServer, type Socket } from "node:net";
import { join } from "node:path";

const socketName = ".s.PGSQL.5432";

export type Network = {
  folder: string;
  /** From now on nothing arrives any more, and nobody hears that. */
  goesSilent: () => void;
  /** New connections work again. One that sent something into the silence stays dead. */
  isBack: () => void;
  /** Waits until this many connections have sent something into the silence. */
  hasLost: (count: number) => Promise<void>;
  stop: () => Promise<void>;
};

/** A network between a client and the server that has its socket in this folder. */
export async function startNetwork(server: string): Promise<Network> {
  const folder = await mkdtemp("/tmp/sanguine-net-");
  const open = new Set<Socket>();
  const lost = new Set<Socket>();
  const waiting = new Set<() => void>();
  let isSilent = false;

  const listener = createServer((client) => {
    const target = connect(join(server, socketName));

    for (const [from, to] of [
      [client, target],
      [target, client],
    ] as const) {
      open.add(from);
      from.on("error", () => {});
      from.on("close", () => {
        open.delete(from);
        to.destroy();
      });
      from.on("data", (bytes) => {
        if (isSilent) {
          lost.add(client);
        }

        if (!lost.has(client)) {
          to.write(bytes);
        }

        for (const look of waiting) {
          look();
        }
      });
    }
  });

  listener.listen(join(folder, socketName));
  await once(listener, "listening");

  return {
    folder,
    goesSilent: () => {
      isSilent = true;
    },
    isBack: () => {
      isSilent = false;
    },
    hasLost: (count) =>
      new Promise((resolve) => {
        const look = (): void => {
          if (lost.size >= count) {
            waiting.delete(look);
            resolve();
          }
        };

        waiting.add(look);
        look();
      }),
    stop: async () => {
      for (const socket of open) {
        socket.destroy();
      }

      listener.close();
      await rm(folder, { recursive: true, force: true });
    },
  };
}
