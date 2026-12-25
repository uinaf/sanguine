import { type ChildProcess, fork } from "node:child_process";
import { join } from "node:path";

import { array, literal, number, object, parse, picklist, string, union, variant } from "valibot";

import type { Answer, Batch, Claim } from "../src/journal.ts";
import type { Step } from "./steps.ts";
import type { Writer } from "./suite.ts";

const Answers = array(
  variant("tag", [
    object({ tag: literal("stored"), head: number() }),
    object({ tag: literal("fenced"), fence: number() }),
    object({ tag: literal("conflict"), head: number() }),
    object({ tag: literal("failed"), reason: picklist(["unavailable", "too_large"]) }),
    object({ tag: literal("unknown") }),
  ]),
);

const Claimed = object({ history: string(), fence: number(), head: number() });

type Heard = ReadonlyArray<Answer> | Claim | "ready" | { endedBy: string };

const nextFrom = (child: ChildProcess): Promise<Heard> =>
  new Promise((resolve) => {
    const hear = (message: unknown): void => {
      child.off("exit", end);
      resolve(parse(union([literal("ready"), Answers, Claimed]), message));
    };

    const end = (code: number | null, signal: string | null): void => {
      child.off("message", hear);
      resolve({ endedBy: signal ?? `exit code ${code}` });
    };

    child.once("message", hear);
    child.once("exit", end);
  });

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
