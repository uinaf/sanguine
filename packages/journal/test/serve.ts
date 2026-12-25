import {
  array,
  type InferOutput,
  instance,
  is,
  number,
  object,
  optional,
  parse,
  picklist,
  string,
} from "valibot";

import type { Answer, ClaimingJournal } from "../src/journal.ts";
import { type Step, steps } from "../../testing/src/steps.ts";
import { takes } from "../../testing/src/takes.ts";

const Claiming = object({ canvas: string() });

const Order = object({
  batches: array(
    object({
      ...{ canvas: string(), log: string(), history: string(), fence: number() },
      ...{ expectedHead: number(), batchId: string(), entries: array(instance(Uint8Array)) },
      edits: optional(
        array(
          object({
            ...{ madeAt: number(), random: instance(Uint8Array) },
            ...{ position: number(), digest: instance(Uint8Array) },
          }),
        ),
        [],
      ),
    }),
  ),
  step: optional(picklist(steps)),
});

/** Does what the process that started this one asks. `dieAt` hears each step where it must die. */
export function serve(
  journal: ClaimingJournal,
  dieAt: (step: Step | undefined) => void = () => {},
): void {
  async function obey({ batches, step }: InferOutput<typeof Order>): Promise<void> {
    const answers: Array<Answer> = [];

    dieAt(step);

    for (const batch of batches) {
      answers.push(await journal.commit(batch));
    }

    process.send?.(answers);
  }

  process.on("message", (message) => {
    if (is(Claiming, message)) {
      void takes(journal, message.canvas).then((claim) => process.send?.(claim));
    } else {
      void obey(parse(Order, message));
    }
  });

  process.send?.("ready");
}
