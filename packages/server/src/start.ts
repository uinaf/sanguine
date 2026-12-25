import { join } from "node:path";

import { type LocalServer, openLocalServer, type Options } from "./server.ts";
import { complain, describe, say, tell, tellTime } from "./words.ts";

export type { AnyAgent } from "./runs.ts";

export type { LocalServer, Page } from "./server.ts";

export type LocalServerOptions = Pick<Options, "canvases" | "agents" | "page"> & {
  /** 4000 when it is missing. */
  readonly port?: number;
  /** `.sanguine/canvas.db` in the folder where the command runs, when it is missing. */
  readonly file?: string;
};

const signals = ["SIGINT", "SIGTERM"] as const;

/**
 * Runs canvases on this computer, for one person and without a login. It prints where they are, and
 * ends with Ctrl+C. What a person can put right is printed as one sentence, and ends the process with
 * the code 1.
 */
export async function startLocalServer(options: LocalServerOptions): Promise<LocalServer> {
  const {
    canvases,
    agents = [],
    page,
    port = 4000,
    file = join(".sanguine", "canvas.db"),
  } = options;

  try {
    const server = await openLocalServer({
      ...{ canvases, agents, port, file, report: tell, note: tellTime },
      ...(page === undefined ? null : { page }),
    });

    let ended: Promise<void> | undefined;

    const end = () => {
      for (const signal of signals) {
        process.off(signal, stop);
      }

      ended ??= Promise.resolve(server[Symbol.asyncDispose]());

      return ended;
    };

    const stop = () => {
      void end().then(() => {
        process.stdout.write("Stopped.\n", () => {
          process.exit();
        });
      });
    };

    for (const signal of signals) {
      process.once(signal, stop);
    }

    say(describe({ canvases: canvases.map(({ name }) => name), url: server.url, file, agents }));

    return { url: server.url, [Symbol.asyncDispose]: end };
  } catch (error) {
    if (Error.isError(error) && error.name === "Refusal") {
      complain(error.message);
      process.exit(1);
    }

    throw error;
  }
}
