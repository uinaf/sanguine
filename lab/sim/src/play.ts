import { createHash } from "node:crypto";

import { fixed } from "./fixed.ts";
import { newStory } from "./generate.ts";
import type { Story } from "./story.ts";
import type { Trouble } from "./verdict.ts";
import { type Options, runStory } from "./world.ts";

export type Found = { readonly name: string; readonly story: Story; readonly trouble: Trouble };

export type Played = {
  readonly counts: ReadonlyMap<string, number>;
  readonly found: ReadonlyArray<Found>;
  readonly events: number;
  /** Of all traces together. */
  readonly digest: string;
};

export type Plan = {
  readonly from: number;
  readonly stories: number;
  readonly servers: number;
  readonly real?: boolean;
  /** Go on after a trouble. */
  readonly all?: boolean;
};

function* storiesOf({ from, stories, servers }: Plan): Generator<{ name: string; story: Story }> {
  if (servers === 1) {
    yield* fixed;
  }

  for (let seed = from; seed < from + stories; seed += 1) {
    yield { name: `seed ${seed}`, story: newStory(seed, servers) };
  }
}

export async function play(module: WebAssembly.Module, plan: Plan): Promise<Played> {
  const { real = false, all = false } = plan;
  const counts = new Map<string, number>();
  const found: Array<Found> = [];
  const digest = createHash("sha256");
  const options: Options = { module, counts, real };
  let events = 0;

  for (const { name, story } of storiesOf(plan)) {
    const result = await runStory(story, options);

    events += result.events;
    digest.update(result.digest);

    if (result.trouble !== undefined) {
      found.push({ name, story, trouble: result.trouble });

      if (!all) {
        break;
      }
    }
  }

  return { counts, found, events, digest: digest.digest("hex") };
}
