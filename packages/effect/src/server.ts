import { join } from "node:path";

import type { LocalServer as Opened, LocalServerOptions } from "@sanguine.build/server";
import { describe, openLocalServer, type Options, say } from "@sanguine.build/server/inside";
import type { AnyCanvas } from "@sanguine.build/core/define";
import { Cause, Context, Effect, Exit, Layer, Option, Predicate } from "effect";

import { type Agent, toPromiseAgent } from "./agent.ts";
import { ServerProblem } from "./errors.ts";

export { ServerProblem };

/** What `defineAgent` gives, for any canvas. */
export type AnyAgent = Agent<AnyCanvas, unknown, unknown, unknown> & { readonly canvas: AnyCanvas };

export type ServerOptions<Agents extends ReadonlyArray<AnyAgent> = ReadonlyArray<AnyAgent>> = (LocalServerOptions extends infer Each ? (Each extends unknown ? Omit<Each, "agents"> : never) : never) & { readonly agents?: Agents };

type ServicesOf<Agents extends ReadonlyArray<AnyAgent>> = Effect.Services<
  ReturnType<Agents[number]["run"]>
>;

export type Pool = Extract<Options, { postgres: unknown }>["postgres"];

type Given = ServerOptions & { readonly postgres?: Pool };

const withDefaults = ({
  agents = [],
  port = 4000,
  file = join(".sanguine", "canvas.db"),
  storage,
  postgres,
  ...others
}: Given) => ({
  options: {
    ...{ ...others, port },
    ...(storage !== undefined ? { storage } : postgres === undefined ? { file } : { postgres }),
  },
  agents,
  savedIn: storage?.name ?? (postgres === undefined ? file : "Postgres"),
});

const start = (options: Options): Effect.Effect<Opened, ServerProblem> =>
  Effect.tryPromise({ try: () => openLocalServer(options), catch: (cause) => cause }).pipe(
    Effect.catch((cause) =>
      Error.isError(cause) && cause.name === "Refusal"
        ? Effect.fail(new ServerProblem({ message: cause.message, cause }))
        : Effect.die(cause),
    ),
  );

/** Canvases on this computer, for one person or a few, and without a login. */
export class LocalServer extends Context.Service<LocalServer, Pick<Opened, "url" | "people">>()(
  "@sanguine.build/effect/LocalServer",
) {
  /** Runs until its scope closes, and prints nothing itself. */
  static layer<const Agents extends ReadonlyArray<AnyAgent> = readonly []>(
    options: ServerOptions<Agents>,
  ): Layer.Layer<LocalServer, ServerProblem, ServicesOf<Agents>>;

  static layer(given: Given): Layer.Layer<LocalServer, ServerProblem, unknown> {
    const { agents, options } = withDefaults(given);

    return Layer.effect(
      LocalServer,
      Effect.gen(function* () {
        const log = Effect.runForkWith(yield* Effect.context());

        const { url, people } = yield* Effect.acquireRelease(
          start({
            ...options,
            agents: yield* Effect.forEach(agents, toPromiseAgent),
            report: (problem) => {
              log(
                Error.isError(problem)
                  ? Effect.logError(problem)
                  : Effect.logError(problem.error).pipe(
                      Effect.annotateLogs("canvas", problem.canvas),
                    ),
              );
            },
            note: (line) => {
              log(Effect.logInfo(line));
            },
          }),
          (server) => Effect.promise(async () => server[Symbol.asyncDispose]()),
        );

        return { url, people };
      }),
    );
  }

  /** The same server as a whole program: it prints where the canvases are, and never ends by itself. */
  static launch<const Agents extends ReadonlyArray<AnyAgent> = readonly []>(
    options: ServerOptions<Agents>,
  ): Effect.Effect<never, ServerProblem, ServicesOf<Agents>>;

  static launch(given: Given): Effect.Effect<never, ServerProblem, unknown> {
    const { agents, options, savedIn } = withDefaults(given);
    const canvases = options.canvases.map(({ name }) => name);

    return Effect.gen(function* () {
      const { people } = yield* LocalServer;

      say(describe({ canvases, people, file: savedIn, agents }));

      return yield* Effect.never;
    }).pipe(Effect.provide(LocalServer.layer(given)));
  }
}

const signals = ["SIGINT", "SIGTERM"] as const;

/**
 * Runs a program until Ctrl+C, as `startLocalServer` does: that ends it with the code 0. What a person
 * can put right is printed as one sentence, and ends the process with the code 1.
 */
export function runMain<Value, E>(program: Effect.Effect<Value, E>): void {
  const fiber = Effect.runFork(program);
  let isStopped = false;

  const listenNoMore = () => {
    for (const signal of signals) {
      process.off(signal, stop);
    }
  };

  const stop = () => {
    isStopped = true;
    listenNoMore();
    fiber.interruptUnsafe();
  };

  for (const signal of signals) {
    process.once(signal, stop);
  }

  fiber.addObserver((exit) => {
    listenNoMore();

    if (isStopped && (Exit.isSuccess(exit) || Cause.hasInterruptsOnly(exit.cause))) {
      process.stdout.write("Stopped.\n", () => {
        process.exit();
      });
    } else if (Exit.isFailure(exit)) {
      const problem = Option.getOrUndefined(Cause.findErrorOption(exit.cause));

      const text =
        Predicate.isTagged(problem, "ServerProblem") && Error.isError(problem)
          ? problem.message
          : Cause.pretty(exit.cause);

      process.stderr.write(`${text}\n`, () => {
        process.exit(1);
      });
    }
  });
}
