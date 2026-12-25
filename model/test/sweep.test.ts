import { expect, test } from "vite-plus/test";

import type { Core } from "../src/core.ts";
import { CoreStopped } from "../src/failure.ts";
import { each, make, reloaded, Story } from "../src/story.ts";
import { openCore } from "./fixture-core.ts";
import { sweep } from "./sensitive.ts";
import type { Source } from "./sensitive.ts";

const errorOf = (work: () => void): string => {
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

  const stopped: Core = {
    step: () => {
      throw new CoreStopped("it stops at once");
    },
  };

  const { takeNext, resultOf } = sweep(
    [{ name: "a change", run: () => "unseen" }],
    ["first", "second", "third", "fourth"].map(sourceOf),
    () => (made.length === 1 ? openCore() : stopped),
  );

  const errors = [
    errorOf(takeNext),
    errorOf(takeNext),
    errorOf(takeNext),
    errorOf(() => resultOf("a change")),
  ];

  const wrong = "Error: the core is wrong without any change: second, step 1, no output";

  expect({ made, errors }).toEqual({
    made: ["first", "second"],
    errors: ["no error", wrong, wrong, wrong],
  });
});
