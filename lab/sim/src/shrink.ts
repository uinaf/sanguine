import type { Step, Story } from "./story.ts";
import { kindOf, type Trouble } from "./verdict.ts";

export type Shrunk = { readonly story: Story; readonly trouble: Trouble; readonly runs: number };

const rounded = (ms: number, to: number): number => Math.round(ms / to) * to;

function* simplerSteps(step: Step): Generator<Step> {
  switch (step.do) {
    case "edit":
      if (step.act !== "create" && step.act !== "move") {
        yield { ...step, act: "move" };
      }

      break;
    case "cut":
      if (step.how !== "clean") {
        yield { ...step, how: "clean" };
      }

      break;
    case "kill":
      if (step.vanishes) {
        yield { ...step, vanishes: false };
      }

      if (step.when !== "now") {
        yield { ...step, when: "now" };
      }

      break;
    case "moment":
      if (step.skip > 0) {
        yield { ...step, skip: 0 };
      }

      break;
    case "journal":
    case "full":
      if (step.times > 1) {
        yield { ...step, times: 1 };
      }

      break;
    default:
  }
}

const moved = (number: number, gone: number): number => (number > gone ? number - 1 : number);

const withoutTab = (story: Story, gone: number): Story => ({
  ...story,
  tabs: story.tabs - 1,
  steps: story.steps.flatMap((step): Array<Step> => {
    if (!("tab" in step)) {
      return [step];
    }

    return step.tab === gone ? [] : [{ ...step, tab: moved(step.tab, gone) }];
  }),
});

const withoutServer = (story: Story): Story => ({
  ...story,
  ...{ servers: 1, last: 1 },
  steps: story.steps
    .filter(({ do: what }) => what !== "route")
    .map((step) => ("server" in step ? { ...step, server: 1 } : step)),
});

/** A story ends after its last step. */
const closed = (story: Story): Story => ({
  ...story,
  lasts: Math.max(story.lasts, ...story.steps.map(({ at }) => at + 1)),
});

function* simplerStories(story: Story): Generator<Story> {
  const { steps } = story;

  for (let size = steps.length >> 1; size > 0; size >>= 1) {
    for (let at = 0; at < steps.length; at += size) {
      yield { ...story, steps: steps.toSpliced(at, size) };
    }
  }

  if (!story.calm) {
    yield { ...story, calm: true };
  }

  for (let tab = 1; tab <= story.tabs && story.tabs > 1; tab += 1) {
    yield withoutTab(story, tab);
  }

  if (story.servers > 1) {
    yield withoutServer(story);
  }

  if (story.last > 1) {
    yield { ...story, last: 1 };
  }

  for (const [at, step] of steps.entries()) {
    for (const simpler of simplerSteps(step)) {
      yield { ...story, steps: steps.with(at, simpler) };
    }
  }

  const soonest = Math.max(0, ...steps.map(({ at }) => at)) + 1;

  for (const lasts of [soonest, rounded(story.lasts, 1000)]) {
    if (lasts >= soonest && lasts < story.lasts) {
      yield { ...story, lasts };
    }
  }

  for (const to of [1000, 100]) {
    const next = steps.map((step) => ({ ...step, at: rounded(step.at, to) }));

    if (next.some(({ at }, index) => at !== steps[index]?.at)) {
      yield { ...story, steps: next };
    }

    for (const [at, step] of steps.entries()) {
      if (rounded(step.at, to) !== step.at) {
        yield {
          ...story,
          steps: steps
            .with(at, { ...step, at: rounded(step.at, to) })
            .toSorted((one, other) => one.at - other.at),
        };
      }
    }
  }
}

/** Leaves things out for as long as the same promise breaks. */
export async function shrink(
  story: Story,
  trouble: Trouble,
  tryStory: (story: Story) => Promise<Trouble | undefined>,
  most = 1500,
): Promise<Shrunk> {
  let best = { story, trouble };
  let runs = 0;
  let isBetter = true;

  while (isBetter && runs < most) {
    isBetter = false;

    for (const next of simplerStories(best.story).map(closed)) {
      runs += 1;

      const found = await tryStory(next);

      if (found !== undefined && kindOf(found) === kindOf(trouble)) {
        best = { story: next, trouble: found };
        isBetter = true;
        break;
      }

      if (runs >= most) {
        break;
      }
    }
  }

  return { ...best, runs };
}
