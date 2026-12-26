import { type ChildProcess, fork } from "node:child_process";
import { once } from "node:events";
import { join } from "node:path";

import {
  array,
  boolean,
  exactOptional,
  instance,
  literal,
  nullable,
  number,
  object,
  optional,
  parse,
  picklist,
  string,
  tuple,
  union,
  variant,
} from "valibot";

import type { Answer, Batch, Claim } from "../src/journal.ts";
import type { Step } from "../../testing/src/steps.ts";
import type { Writer } from "../../testing/src/suite.ts";

export const Place = object({ position: number(), digest: instance(Uint8Array) });

export const Answers = array(
  variant("tag", [
    object({ tag: literal("stored"), head: number() }),
    object({ tag: literal("fenced"), fence: number() }),
    object({ tag: literal("conflict"), head: number() }),
    object({ tag: literal("known"), edits: array(optional(Place)) }),
    object({ tag: literal("failed"), reason: picklist(["unavailable", "too_large", "full"]) }),
    object({ tag: literal("unknown"), reason: exactOptional(literal("full")) }),
  ]),
);

export const Claimed = object({
  ...{ history: string(), fence: number(), head: number() },
  earlier: array(object({ history: string(), backTo: number() })),
  wasFree: boolean(),
});

type Heard = ReadonlyArray<Answer> | Claim | "ready" | { endedBy: string };

const Ended = tuple([nullable(number()), nullable(string())]);

async function nextFrom(child: ChildProcess): Promise<Heard> {
  const heard = new AbortController();
  const { signal } = heard;

  try {
    return await Promise.race([
      once(child, "message", { signal }).then(([message]) =>
        parse(union([literal("ready"), Answers, Claimed]), message),
      ),
      once(child, "exit", { signal }).then((ended) => {
        const [code, killedBy] = parse(Ended, ended);

        return { endedBy: killedBy ?? `exit code ${code}` };
      }),
    ]);
  } finally {
    heard.abort();
  }
}

export type SecondProcess = Omit<Writer, "dies"> & {
  /** Sends a batch, and says which signal or exit code ended the process. */
  endsAt: (batch: Batch, step: Step) => Promise<string>;
};

/** Starts a program of this folder that calls `serve`. */
export async function startProcess(
  program: string,
  args: Array<string>,
  children: Set<ChildProcess>,
): Promise<SecondProcess> {
  const child = fork(join(import.meta.dirname, program), args, { serialization: "advanced" });

  children.add(child);

  if ((await nextFrom(child)) !== "ready") {
    throw new Error("the second process did not start");
  }

  return {
    claims: async (canvas) => {
      child.send({ canvas });

      const heard = await nextFrom(child);

      if (heard === "ready" || !("fence" in heard)) {
        throw new Error("the second process did not claim");
      }

      return heard;
    },
    commits: async (batches) => {
      child.send({ batches });

      const heard = await nextFrom(child);

      if (heard === "ready" || "endedBy" in heard || "fence" in heard) {
        throw new Error("the second process did not answer");
      }

      return heard;
    },
    endsAt: async (batch, step) => {
      child.send({ batches: [batch], step });

      const heard = await nextFrom(child);

      return heard === "ready" || !("endedBy" in heard) ? "nothing" : heard.endedBy;
    },
  };
}
