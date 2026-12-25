import { generate } from "../src/generate.ts";
import { openModel } from "../src/model.ts";
import { Run } from "../src/run.ts";

/** The first input that a core gets when this seed is compared. The seed must begin with an input. */
export function firstInputOf(seed: number): Uint8Array {
  const core = openModel();
  let first: Uint8Array | undefined;

  const run = new Run({
    step: (input) => {
      first ??= Uint8Array.from(input);

      return core.step(input);
    },
  });

  const [op] = generate(seed, 40);
  const [sent] = op === undefined ? [] : run.plan(op, openModel()).inputs;

  if (sent !== undefined) {
    run.send(sent);
  }

  if (first === undefined) {
    throw new Error(`seed ${seed} does not begin with an input`);
  }

  return first;
}
