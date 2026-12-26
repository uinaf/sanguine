import { any } from "valibot";
import { expect, test } from "vite-plus/test";

import { CouldNotRun } from "../../../tools/exit.ts";
import { startPart } from "../src/part.ts";

test("a part of the crowd that never answers ends the run", async () => {
  await using mute = startPart("../test/mute.ts", undefined);

  await expect(mute.ask("work", any(), {}, 200)).rejects.toThrow(
    new CouldNotRun('../test/mute.ts had no answer to "work" for 0.2 s'),
  );
});
