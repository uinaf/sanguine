import { fork } from "node:child_process";
import { join } from "node:path";

import {
  type GenericSchema,
  type InferOutput,
  number,
  object,
  optional,
  parse,
  string,
  unknown,
} from "valibot";

import { CouldNotRun } from "../../../tools/exit.ts";
import { Call, type Given } from "./told.ts";

const Answer = object({ id: number(), problem: optional(string()), given: optional(unknown()) });

const patienceMs = 180_000;
const options = ["--no-warnings", "--max-old-space-size=8000"];

type Handlers = Readonly<Record<string, (given: Given) => Promise<object | void>>>;

/** Answers what the main process asks. It ends with the main process. */
export function serve(handlers: Handlers): void {
  process.once("disconnect", () => {
    process.exit();
  });
  process.on("message", (message) => {
    const { id, name, given } = parse(Call, message);

    const run = async () => {
      const handler = handlers[name];

      if (handler === undefined) {
        throw new Error(`there is no ${name}`);
      }

      return handler(given);
    };

    run().then(
      (answer) => process.send?.({ id, given: answer }),
      (error: unknown) =>
        process.send?.({ id, problem: Error.isError(error) ? (error.stack ?? "") : String(error) }),
    );
  });
}

export type Part = AsyncDisposable & {
  readonly ask: <S extends GenericSchema>(
    name: string,
    schema: S,
    given?: Given,
    ms?: number,
  ) => Promise<InferOutput<S>>;
};

/** A part of the crowd in a process of its own. `core` is the number of the processor that it gets. */
export function startPart(file: string, core: number | undefined): Part {
  const asked = new Map<number, PromiseWithResolvers<unknown>>();
  let last = 0;

  const child = fork(join(import.meta.dirname, file), {
    ...(core === undefined
      ? { execArgv: options }
      : { execPath: "taskset", execArgv: ["-c", String(core), process.execPath, ...options] }),
  });

  const ended = Promise.withResolvers<void>();

  child.once("exit", (code, signal) => {
    for (const each of asked.values()) {
      each.reject(new Error(`${file} ended: ${code ?? signal}`));
    }

    ended.resolve();
  });
  child.on("message", (message) => {
    const { id, problem, given } = parse(Answer, message);
    const waiting = asked.get(id);

    asked.delete(id);

    if (problem === undefined) {
      waiting?.resolve(given);
    } else {
      waiting?.reject(new Error(`${file}: ${problem}`));
    }
  });

  return {
    ask: async (name, schema, given, ms = patienceMs) => {
      const waiting = Promise.withResolvers<unknown>();

      last += 1;
      asked.set(last, waiting);
      child.send({ id: last, name, given });

      const timer = setTimeout(() => {
        waiting.reject(new CouldNotRun(`${file} had no answer to "${name}" for ${ms / 1000} s`));
      }, ms);

      try {
        return parse(schema, await waiting.promise);
      } finally {
        clearTimeout(timer);
      }
    },
    [Symbol.asyncDispose]: async () => {
      child.kill("SIGKILL");
      await ended.promise;
    },
  };
}
