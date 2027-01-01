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
  /** Without the written ones. */
  readonly stories: number;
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
  /** Play the fixed stories before the seeds. */
  readonly fixed?: boolean;
  /** Play the stories whose seed divides by this as an undo story. */
  readonly undoEvery?: number;
  /** Go on after a trouble. */
  readonly all?: boolean;
  /** Asked before each story but the first. */
  readonly isOver?: () => boolean;
  /** After each story. */
  readonly onPlayed?: (stories: number, found: ReadonlyArray<Found>) => void;
};

function* storiesOf({
  from,
  stories,
  servers,
  fixed: withFixed = true,
  undoEvery,
}: Plan): Generator<{ name: string; story: Story; isNew: boolean }> {
  if (servers === 1 && withFixed) {
    for (const { name, rule, story } of fixed) {
      yield { name: `${name} (${rule})`, story, isNew: false };
    }
  }

  for (let seed = from; seed < from + stories; seed += 1) {
    const undo = undoEvery !== undefined && seed % undoEvery === 0;

    yield { name: `seed ${seed}`, story: newStory(seed, servers, undo), isNew: true };
  }
}

export async function play(options: Options, plan: Plan): Promise<Played> {
  const { all = false, isOver = () => false, onPlayed } = plan;
  const counts = new Map<string, number>();
  const found: Array<Found> = [];
  const digest = createHash("sha256");
  let events = 0;
  let noted = 0;
  let seeds = 0;

  for (const { name, story, isNew } of storiesOf(plan)) {
    if (seeds > 0 && isOver()) {
      break;
    }

    const result = await runStory(story, { ...options, counts });

    events += result.events;
    noted += result.noted;
    digest.update(result.digest);
    seeds += isNew ? 1 : 0;

    if (result.troubles.length > 0) {
      found.push({ name, story, troubles: result.troubles });

      if (!all) {
        break;
      }
    }

    onPlayed?.(seeds, found);
  }

  return { stories: seeds, counts, found, events, noted, digest: digest.digest("hex") };
}
