import { createHash } from "node:crypto";

import { fixed } from "./fixed.ts";
import { newStory } from "./generate.ts";
import type { Story } from "./story.ts";
import type { Trouble } from "./verdict.ts";
import { type Options, runStory } from "./world.ts";

export type Found = {
  readonly name: string;
  readonly story: Story;
  readonly troubles: ReadonlyArray<Trouble>;
};

export type Played = {
  readonly counts: ReadonlyMap<string, number>;
  readonly found: ReadonlyArray<Found>;
  readonly events: number;
  /** What only a lenient run goes on after. */
  readonly noted: number;
  /** Of all traces together. */
  readonly digest: string;
};

export type Plan = {
  readonly from: number;
  readonly stories: number;
  readonly servers: number;
  /** Go on after a trouble. */
  readonly all?: boolean;
};

function* storiesOf({ from, stories, servers }: Plan): Generator<{ name: string; story: Story }> {
  if (servers === 1) {
    for (const { name, rule, story } of fixed) {
      yield { name: `${name} (${rule})`, story };
    }
  }

  for (let seed = from; seed < from + stories; seed += 1) {
    yield { name: `seed ${seed}`, story: newStory(seed, servers) };
  }
}

export async function play(options: Options, plan: Plan): Promise<Played> {
  const { all = false } = plan;
  const counts = new Map<string, number>();
  const found: Array<Found> = [];
  const digest = createHash("sha256");
  let events = 0;
  let noted = 0;

  for (const { name, story } of storiesOf(plan)) {
    const result = await runStory(story, { ...options, counts });

    events += result.events;
    noted += result.noted;
    digest.update(result.digest);

    if (result.troubles.length > 0) {
      found.push({ name, story, troubles: result.troubles });

      if (!all) {
        break;
      }
    }
  }

  return { counts, found, events, noted, digest: digest.digest("hex") };
}
