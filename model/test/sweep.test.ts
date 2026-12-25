import { expect, test } from "vite-plus/test";

import { CoreStopped } from "../src/failure.ts";
import { each, make, reloaded, Story } from "../src/story.ts";
import { sweep } from "./sensitive.ts";
import type { Source } from "./sensitive.ts";

const errorOf = (work: () => unknown): string => {
  try {
    work();
  } catch (error) {
    return String(error);
  }

  return "no error";
};

test("a wrong core ends the search at the first source that shows it", () => {
  const made: Array<string> = [];

  const sourceOf = (name: string): Source => ({
    name,
    makeOps: () => {
      made.push(name);

      return [...each(new Story("A").edit({ id: "ann" }, make("o"))), reloaded];
    },
  });

  const { takeNext, resultOf } = sweep(
    [{ name: "a change", run: () => "unseen" }],
    [sourceOf("first"), sourceOf("second"), sourceOf("third")],
    () => ({
      step: () => {
        throw new CoreStopped("it stops at once");
      },
    }),
  );

  const errors = [errorOf(takeNext), errorOf(takeNext), errorOf(() => resultOf("a change"))];

  expect({ made, errors }).toEqual({
    made: ["first"],
    errors: Array.from(errors, () => errors[0]),
  });

  expect(errors[0]).toBe("Error: the core is wrong without any change: first, step 1, no output");
});
