import { canvasesOf, type Step, type Story } from "./story.ts";
import { nameOfTrouble, type Trouble } from "./verdict.ts";

export type Shrunk = { readonly story: Story; readonly trouble: Trouble; readonly runs: number };

type Simpler = { readonly story: Story; readonly tabAs?: (tab: number) => number | undefined };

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
      if (step.gently) {
        yield { ...step, gently: false };
      }

      if (step.vanishes) {
        yield { ...step, vanishes: false };
      }

      if (step.when !== "now") {
        yield { ...step, when: "now" };
      }

      break;
    case "still":
    case "outage":
      if (step.lasts > 1000) {
        yield { ...step, lasts: rounded(step.lasts / 2, 1000) };
      }

      break;
    case "close":
      if (step.forGood) {
        yield { ...step, forGood: false };
      }

      break;
    case "moment":
      if (step.skip > 0) {
        yield { ...step, skip: 0 };
      }

      break;
    case "decide":
      if (step.item > 0) {
        yield { ...step, item: step.item - 1 };
      }

      if (step.how === "send") {
        yield { ...step, how: "drop" };
      }

      break;
    case "full":
      if (step.stays) {
        yield { ...step, stays: false };
      }

      if (step.times > 1) {
        yield { ...step, times: 1 };
      }

      break;
    case "hold": {
      const [card] = step.cards;

      if (card !== undefined && step.cards.length > 1) {
        yield { ...step, cards: [card] };
      }

      break;
    }

    case "slow clock":
      if (step.percent > 1) {
        yield { ...step, percent: 1 };
      }

      break;
    case "stall":
      if (step.way === "both") {
        yield { ...step, way: "up" };
        yield { ...step, way: "down" };
      }

      break;
    case "journal":
      if (step.times > 1) {
        yield { ...step, times: 1 };
      }

      break;
    default:
  }
}

const moved = (number: number, gone: number): number => (number > gone ? number - 1 : number);

function authorsWithout(authors: Story["authors"], gone: number): Story["authors"] {
  const left = authors?.toSpliced(gone - 1, 1);

  return left?.map((author) => left.indexOf(author) + 1);
}

function agentsWithout({ tabs, authors, agents }: Story, gone: number): Story["agents"] {
  const now = authorsWithout(authors, gone);
  const names = new Map<number, number>();

  for (let tab = 1; tab <= tabs; tab += 1) {
    if (tab !== gone) {
      names.set(authors?.[tab - 1] ?? tab, now?.[moved(tab, gone) - 1] ?? moved(tab, gone));
    }
  }

  const left = Array.from({ length: tabs - 1 }, () => 0);

  for (const [before, name] of names) {
    const person = agents?.[before - 1] ?? 0;

    left[name - 1] = person === 0 ? 0 : (names.get(person) ?? tabs);
  }

  return left.some((person) => person > 0) ? left : undefined;
}

export const withoutTab = (story: Story, gone: number): Story => ({
  ...story,
  tabs: story.tabs - 1,
  homes: story.homes?.toSpliced(gone - 1, 1),
  authors: authorsWithout(story.authors, gone),
  agents: agentsWithout(story, gone),
  steps: story.steps.flatMap((step): Array<Step> => {
    if (!("tab" in step)) {
      return [step];
    }

    if (step.tab === gone || (step.do === "run" && step.of === gone)) {
      return [];
    }

    return [
      {
        ...step,
        tab: moved(step.tab, gone),
        ...(step.do === "run" && { of: moved(step.of, gone) }),
      },
    ];
  }),
});

const onOneCanvas = (story: Story): Story => ({
  ...story,
  homes: undefined,
  steps: story.steps.map((step) => (step.do === "visit" ? { ...step, canvas: undefined } : step)),
});

const closed = (story: Story): Story => ({
  ...story,
  lasts: Math.max(story.lasts, ...story.steps.map(({ at }) => at + 1)),
});

function* simplerStories(story: Story): Generator<Simpler> {
  const { steps } = story;

  for (let size = steps.length >> 1; size > 0; size >>= 1) {
    for (let at = 0; at < steps.length; at += size) {
      yield { story: { ...story, steps: steps.toSpliced(at, size) } };
    }
  }

  if (!story.calm) {
    yield { story: { ...story, calm: true } };
  }

  if (canvasesOf(story).length > 1) {
    yield { story: onOneCanvas(story) };
  }

  if (story.authors !== undefined && story.agents === undefined) {
    yield { story: { ...story, authors: undefined } };
  }

  for (let tab = 1; tab <= story.tabs && story.tabs > 1; tab += 1) {
    yield {
      story: withoutTab(story, tab),
      tabAs: (each) => (each === tab ? undefined : moved(each, tab)),
    };
  }

  if (story.last > 1) {
    yield { story: { ...story, last: 1 } };
  }

  for (const [at, step] of steps.entries()) {
    for (const simpler of simplerSteps(step)) {
      yield { story: { ...story, steps: steps.with(at, simpler) } };
    }
  }

  const soonest = Math.max(0, ...steps.map(({ at }) => at)) + 1;

  for (const lasts of [soonest, rounded(story.lasts, 1000)]) {
    if (lasts >= soonest && lasts < story.lasts) {
      yield { story: { ...story, lasts } };
    }
  }

  for (const to of [1000, 100]) {
    const next = steps.map((step) => ({ ...step, at: rounded(step.at, to) }));

    if (next.some(({ at }, index) => at !== steps[index]?.at)) {
      yield { story: { ...story, steps: next } };
    }

    for (const [at, step] of steps.entries()) {
      if (rounded(step.at, to) !== step.at) {
        yield {
          story: {
            ...story,
            steps: steps
              .with(at, { ...step, at: rounded(step.at, to) })
              .toSorted((one, other) => one.at - other.at),
          },
        };
      }
    }
  }
}

function sameIn(trouble: Trouble, { tabAs = (tab) => tab }: Simpler): string | undefined {
  if (trouble.tag !== "broken" || trouble.tab === undefined) {
    return nameOfTrouble(trouble);
  }

  const tab = tabAs(trouble.tab);

  return tab === undefined ? undefined : nameOfTrouble({ ...trouble, tab });
}

/**
 * Leaves things out for as long as the same failure stays: the same kind, about the same thing,
 * for the same person, with the same number of servers.
 */
export async function shrink(
  story: Story,
  trouble: Trouble,
  tryStory: (story: Story) => Promise<ReadonlyArray<Trouble>>,
  most = 1500,
): Promise<Shrunk> {
  let best = { story, trouble };
  let runs = 0;
  let isBetter = true;

  while (isBetter && runs < most) {
    isBetter = false;

    for (const simpler of simplerStories(best.story)) {
      const name = sameIn(best.trouble, simpler);
      const next = closed(simpler.story);

      if (name === undefined) {
        continue;
      }

      runs += 1;

      const found = (await tryStory(next)).find((each) => nameOfTrouble(each) === name);

      if (found !== undefined) {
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
