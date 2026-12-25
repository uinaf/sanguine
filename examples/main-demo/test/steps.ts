import { type Change, changesIn, type Weeks, weeksIn } from "./log.ts";
import { lookFor, type Stage, type Tab } from "./stage.ts";

export type Fact = { readonly what: string; readonly wanted: string; readonly got: string };

export type Step<S> = {
  readonly name: string;
  readonly play: (stage: S) => AsyncGenerator<Fact>;
};

const five = [
  "Find a stage",
  "Borrow the tents",
  "Name a lead helper",
  "Design the poster",
  "Buy the prizes",
];

const askPlanner = "Move every task one week later";
const movedLater = "35 on week 11, 5 on week 20";

function countWeeks(weeks: Weeks): string {
  const byWeek = Map.groupBy(Object.values(weeks), (week) => week);

  return [...byWeek]
    .toSorted(([one], [other]) => one - other)
    .map(([week, cards]) => `${cards.length} on week ${week}`)
    .join(", ");
}

function countWriters(changes: ReadonlyArray<Change>): string {
  const byWriter = Map.groupBy(changes, ({ writer }) => writer);

  return [...byWriter]
    .map(([writer, all]) => `${all.length} by ${writer.replace(/ in run \d+ /u, " in one run ")}`)
    .join(", ");
}

const inWords = (weeks: Weeks): string =>
  JSON.stringify(Object.entries(weeks).toSorted(([one], [other]) => (one < other ? -1 : 1)));

async function onScreen(what: string, tab: Tab, wanted: string): Promise<Fact> {
  return { what, wanted, got: await lookFor(async () => countWeeks(await tab.weeks()), wanted) };
}

async function hasStatus(what: string, tab: Tab, wanted: string): Promise<Fact> {
  return { what, wanted, got: await lookFor(tab.status, wanted) };
}

const missing = (what: string, wanted: string): Fact => ({
  ...{ what, wanted },
  got: "a test that does not look yet",
});

async function* sameAsLog({ ann, other }: Stage, weeks: Weeks): AsyncGenerator<Fact> {
  const wanted = inWords(weeks);

  yield { what: "the canvas that Ann sees", wanted, got: inWords(await ann.weeks()) };
  yield { what: "the canvas in her second tab", wanted, got: inWords(await other.weeks()) };
}

export const steps: ReadonlyArray<Step<Stage>> = [
  {
    name: "Ann adds 40 cards",
    async *play({ ann }) {
      await ann.clicks("Add 40 cards");
      yield await onScreen("the weeks that Ann sees", ann, "40 on week 10");
      yield await hasStatus("what her page says", ann, "Saved");
    },
  },
  {
    name: "the agent runs",
    async *play({ ann, other }) {
      await ann.clicks(askPlanner);
      yield await onScreen("the weeks that Ann sees", ann, "40 on week 11");
      yield await onScreen("the weeks in her second tab", other, "40 on week 11");
      yield {
        what: "the button for the agent, after its work",
        wanted: "on",
        got: await lookFor(() => ann.button(askPlanner), "on"),
      };
    },
  },
  {
    name: "Ann sets five of them to 20",
    async *play({ ann, other }) {
      for (const title of five) {
        await ann.sets(title, 20);
      }

      yield await onScreen("the weeks in her second tab", other, movedLater);
      yield await hasStatus("what her page says", ann, "Saved");
    },
  },
  {
    name: "the server is killed and comes back",
    async *play(stage) {
      const { ann, other, kill, start } = stage;

      await kill();
      yield await hasStatus("what her page says without a server", ann, "No connection");
      yield await hasStatus("what her second tab says without a server", other, "No connection");

      const log = await stage.log();
      const weeks = weeksIn(log);

      yield { what: "the weeks in the log", wanted: movedLater, got: countWeeks(weeks) };
      yield {
        what: "who made the changes in the log",
        wanted: "40 by Planner in one run for you, 5 by you",
        got: countWriters(changesIn(log)),
      };
      await start();
      yield await hasStatus("what her page says", ann, "Saved");
      yield await hasStatus("what her second tab says", other, "Saved");
      yield* sameAsLog(stage, weeks);
      yield {
        what: "how often each page was loaded",
        wanted: "1 and 1",
        got: `${ann.loads()} and ${other.loads()}`,
      };
      yield missing("the button for the undo", "the name of the run");
    },
  },
  {
    name: "one click",
    async *play() {
      yield missing("the file", "35 on week 10, 5 on week 20, in one new entry");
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
      yield missing("the late change", "a refusal and the same file");
    },
  },
  {
    name: "the model reads the log alone",
    async *play(stage) {
      await stage.kill();
      yield* sameAsLog(stage, weeksIn(await stage.log()));
    },
  },
];

export type Outcome = { readonly reached: number; readonly next: string };

/** Plays the steps up to the first thing that is not as it must be. */
export async function playSteps<S>(all: ReadonlyArray<Step<S>>, stage: S): Promise<Outcome> {
  for (const [reached, { play }] of all.entries()) {
    let count = 0;

    for await (const { what, wanted, got } of play(stage)) {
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
