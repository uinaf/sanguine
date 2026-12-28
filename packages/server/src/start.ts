import { join } from "node:path";

import type { Storage } from "@sanguine.build/journal/storage";

import { type LocalServer, openLocalServer, type Options } from "./server.ts";
import { complain, describe, say, tell, tellTime } from "./words.ts";

export type { AnyAgent } from "./runs.ts";

export type { LocalServer, Page, Person } from "./server.ts";

export type { Storage };

export type LocalServerOptions = Pick<
  Options,
  "canvases" | "agents" | "page" | "people" | "requireAgentApproval"
> & {
  /** 4000 when it is missing. With several `people`, the others get the ports after it. */
  readonly port?: number;
} & (
    | {
        /** `.sanguine/canvas.db` in the folder where the command runs, when it is missing. */
        readonly file?: string;
        readonly storage?: never;
      }
    | {
        /** In place of a file, for example `postgres(pool)` of `@sanguine.build/journal/postgres`. */
        readonly storage: Storage;
        readonly file?: never;
      }
  );

const signals = ["SIGINT", "SIGTERM"] as const;

/**
 * Runs canvases on this computer, for one person or a few, and without a login. It prints where they are, and
 * ends with Ctrl+C. What a person can put right is printed as one sentence, and ends the process with
 * the code 1.
 */
export async function startLocalServer(options: LocalServerOptions): Promise<LocalServer> {
  const {
    canvases,
    agents = [],
    page,
    people,
    port = 4000,
    storage,
    file = join(".sanguine", "canvas.db"),
  } = options;

  try {
    const server = await openLocalServer({
      ...{ canvases, agents, port, report: tell, note: tellTime },
      requireAgentApproval: options.requireAgentApproval ?? false,
      ...(storage === undefined ? { file } : { storage }),
      ...(page === undefined ? null : { page }),
      ...(people === undefined ? null : { people }),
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

    say(
      describe({
        ...{ canvases: canvases.map(({ name }) => name), people: server.people },
        ...{ file: storage?.name ?? file, agents },
      }),
    );

    return {
      url: server.url,
      people: server.people,
      review: server.review,
      [Symbol.asyncDispose]: end,
    };
  } catch (error) {
    if (Error.isError(error) && error.name === "Refusal") {
      complain(error.message);
      process.exit(1);
    }

    throw error;
  }
}
