import {
  type BoardTab,
  countWeeks,
  lookFor,
  movesOf,
  type Story,
  weeksOf,
  type Weeks,
  writersOf,
} from "./board.ts";

type Fact = { what: string; wanted: string; got: string };

type Scene = Story & { ann: BoardTab; other: BoardTab };

type Step<S> = { name: string; play: (scene: S) => AsyncGenerator<Fact> };

const five = [3, 11, 18, 25, 36];

const inWords = (weeks: Weeks): string => JSON.stringify(weeks);

async function onScreen(what: string, tab: BoardTab, wanted: string): Promise<Fact> {
  return { what, wanted, got: await lookFor(async () => countWeeks(await tab.weeks()), wanted) };
}

async function inStorage({ saved }: Scene, wanted: string): Promise<Fact> {
  return {
    what: "the saved weeks",
    wanted,
    got: await lookFor(async () => countWeeks(weeksOf(await saved())), wanted),
  };
}

async function hasStatus(tab: BoardTab, wanted: string): Promise<Fact> {
  return { what: "what the page says", wanted, got: await lookFor(tab.status, wanted) };
}

const missing = (what: string, wanted: string): Fact => ({
  ...{ what, wanted },
  got: "a test that does not look yet",
});

const movedLater = "35 on week 11, 5 on week 20";

const steps: ReadonlyArray<Step<Scene>> = [
  {
    name: "Ann adds 40 cards",
    async *play(scene) {
      await scene.ann.clicks("Add 40 cards");
      yield await onScreen("the weeks that Ann sees", scene.ann, "40 on week 10");
      yield await hasStatus(scene.ann, "Saved");
      yield await inStorage(scene, "40 on week 10");
    },
  },
  {
    name: "the agent runs",
    async *play(scene) {
      await scene.ann.clicks("Ask the planner");
      yield await onScreen("the weeks that Ann sees", scene.ann, "40 on week 11");
      yield await inStorage(scene, "40 on week 11");

      const moves = movesOf(await scene.saved());

      yield { what: "the saved changes", wanted: "40", got: String(moves.length) };
      yield {
        what: "writer of the 40 changes",
        wanted: "the planner in one run for ann",
        got: writersOf(moves),
      };
    },
  },
  {
    name: "Ann sets five of them to 20",
    async *play(scene) {
      for (const card of five) {
        await scene.ann.sets(card, 20);
      }

      yield await onScreen("the weeks in her second tab", scene.other, movedLater);
      yield await hasStatus(scene.ann, "Saved");
      yield await inStorage(scene, movedLater);
    },
  },
  {
    name: "the server is killed and comes back",
    async *play(scene) {
      await scene.lab.kill();
      yield await hasStatus(scene.other, "Nothing to save. No connection");
      await scene.lab.start();
      yield await hasStatus(scene.ann, "Saved");
      yield await hasStatus(scene.other, "Nothing to save");
      yield await onScreen("the weeks that Ann sees", scene.ann, movedLater);
      yield await onScreen("the weeks in her second tab", scene.other, movedLater);
      yield missing("the button for the undo", "the name of the run");
    },
  },
  {
    name: "one click",
    async *play(scene) {
      yield { what: "the undo button", wanted: "on", got: await scene.ann.button("undo") };
      yield missing("the saved weeks", "35 on week 10, 5 on week 20, in one new entry");
    },
  },
  {
    name: "the list",
    async *play() {
      yield missing("the list of what stayed", "exactly the five cards, by title, with week 20");
    },
  },
  {
    name: "a click in the other tab after a second kill",
    async *play() {
      yield missing("the second answer", "the same list and no new entry");
    },
  },
  {
    name: "a late change of the run arrives",
    async *play() {
      yield missing("the late change", "a refusal and the same saved weeks");
    },
  },
  {
    name: "the model reads the log alone",
    async *play({ saved, ann, other }) {
      const wanted = inWords(weeksOf(await saved()));

      yield { what: "the canvas that Ann sees", wanted, got: inWords(await ann.weeks()) };
      yield { what: "the canvas in her second tab", wanted, got: inWords(await other.weeks()) };
    },
  },
];

export const stepCount = steps.length;

type Outcome = { reached: number; next: string };

/** Plays the steps up to the first thing that is not as it must be. */
export async function playSteps<S>(all: ReadonlyArray<Step<S>>, scene: S): Promise<Outcome> {
  for (const [reached, { play }] of all.entries()) {
    let count = 0;

    for await (const { what, wanted, got } of play(scene)) {
      if (got !== wanted) {
        return { reached, next: `step ${reached + 1}, ${what}: wanted ${wanted}, got ${got}` };
      }

      count += 1;
    }

    if (count === 0) {
      return { reached, next: `step ${reached + 1} compares nothing` };
    }
  }

  return { reached: all.length, next: "nothing" };
}

export const playDemo = async (story: Story): Promise<Outcome> =>
  playSteps(steps, { ...story, ann: await story.opens(), other: await story.opens() });
