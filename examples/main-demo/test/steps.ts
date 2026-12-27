import { type Change, changesIn, type Log, tasksIn, undosIn, type Weeks, weeksIn } from "./log.ts";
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

const restored = [
  ...["Choose the date", "Ask the neighbours", "Write to the town", "Draw the street plan"],
  ...["Book the band", "Book the choir", "Invite the school"],
  ...["Rent 60 tables", "Rent 240 chairs", "Count the plugs"],
  ...["Order the lights", "Rent a generator", "Plan the parking", "Close the street"],
  ...["Find ten helpers", "Ask the fire brigade", "Book first aid"],
  ...["Set the budget", "Ask for donations", "Open a cash box", "Insure the day"],
  ...["Print the poster", "Hang the poster", "Tell the newspaper"],
  ...["Plan the menu", "Find three bakers", "Order the bread", "Order the drinks"],
  ...["Borrow the grill", "Buy the cups", "Plan the games"],
  ...["Order the bins", "Write the rain plan", "Clean the street", "Thank everybody"],
];

function* afterUndo(log: Log): Generator<Fact> {
  const tasks = tasksIn(log);
  const expected = [...five, ...restored];

  for (const title of expected) {
    const matches = tasks.filter((task) => task.title === title);
    yield {
      what: `${title} in the reopened log`,
      wanted: `week ${five.includes(title) ? 20 : 10} by you`,
      got:
        matches.map(({ week, writer }) => `week ${JSON.stringify(week)} by ${writer}`).join(", ") ||
        "missing",
    };
  }

  yield { what: "tasks in the log", wanted: "40", got: String(tasks.length) };
}

const askPlanner = "Move every task one week later";
const movedLater = "35 on week 11, 5 on week 20";
const undone = `Planner, for you: ${askPlanner}. Undone by you. 35 cards are back. 5 cards stay as they are:`;

const fiveStay = five
  .map((title) => `${title}: week 20, by you`)
  .toSorted()
  .join(" | ");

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

async function* sameAsLog({ ann, other }: Stage, weeks: Weeks): AsyncGenerator<Fact> {
  const wanted = inWords(weeks);

  yield { what: "the canvas that Ann sees", wanted, got: inWords(await ann.weeks()) };
  yield { what: "the canvas in her second tab", wanted, got: inWords(await other.weeks()) };
}

async function* isBack({ ann, other }: Stage): AsyncGenerator<Fact> {
  yield await onScreen("the weeks that Ann sees", ann, "35 on week 10, 5 on week 20");
  yield await onScreen("the weeks in her second tab", other, "35 on week 10, 5 on week 20");
}

async function* endsTooSoon(
  { ann, printed, isSurelyLate }: Stage,
  button: "Stop" | "Undo",
  how: string,
): AsyncGenerator<Fact> {
  const refusal =
    ", 1 not: This belongs to a run that has ended, and nothing more of it is saved. Drop this change.";

  const wanted = `Planner ${how}. Some edits saved${isSurelyLate ? refusal : "."}`;

  const says = async () => {
    const words = printed()
      .replaceAll(/\s+/gu, " ")
      .replaceAll(/\b\d+ edits? saved/gu, "Some edits saved")
      .replaceAll(refusal, isSurelyLate ? refusal : ".");

    return words.includes(wanted) ? wanted : words;
  };

  const hasMoved = async () => (Object.values(await ann.weeks()).includes(11) ? "yes" : "no");

  await ann.clicks(askPlanner);
  yield {
    what: "a card that the agent has moved",
    wanted: "yes",
    got: await lookFor(hasMoved, "yes"),
  };
  await ann.clicks(button);
  yield { what: "what the server says about the run", wanted, got: await lookFor(says, wanted) };
}

export const steps: ReadonlyArray<Step<Stage>> = [
  {
    name: "Ann adds 40 cards",
    async *play({ ann, plan }) {
      yield { what: "the canvas that the page has loaded", wanted: plan, got: ann.plans() };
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
      yield {
        what: "the errors in the console of both tabs",
        wanted: "",
        got: ann.errors() + other.errors(),
      };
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
      yield {
        what: "the run and its buttons",
        wanted: `Planner, for you: ${askPlanner}. 40 cards. Finished | Undo`,
        got: await ann.run(),
      };
    },
  },
  {
    name: "one click",
    async *play({ log, ann, other, kill, start }) {
      await other.disconnects();
      yield await hasStatus(
        "what her second tab says without a connection",
        other,
        "No connection",
      );
      await ann.clicks("Undo");
      yield await onScreen("the weeks that Ann sees", ann, "35 on week 10, 5 on week 20");
      yield await hasStatus("what her page says", ann, "Saved");
      await kill();

      const reopened = (await log()).map((entry) =>
        Buffer.from(
          Buffer.from(entry)
            .toString("latin1")
            .replaceAll("Find a stage", "Swap a stage")
            .replaceAll("Buy the cups", "Find a stage")
            .replaceAll("Swap a stage", "Buy the cups"),
          "latin1",
        ),
      );

      yield {
        what: "the undo in the log",
        wanted: "1 undo, then nothing",
        got: undosIn(reopened),
      };
      yield* afterUndo(reopened);
      yield {
        what: "the canvas after undo",
        wanted: inWords(weeksIn(reopened)),
        got: inWords(await ann.weeks()),
      };
      await start();
    },
  },
  {
    name: "the list",
    async *play({ ann }) {
      yield await hasStatus("what her page says after a new start", ann, "Saved");
      yield { what: "the line of the run", wanted: undone, got: await ann.run() };
      yield { what: "the list of what stayed", wanted: fiveStay, got: await ann.kept() };
    },
  },
  {
    name: "a click in the other tab after a second kill",
    async *play({ log, other, kill, start }) {
      await other.clicks("Undo");
      yield {
        what: "the click without a connection",
        wanted: `Planner, for you: ${askPlanner}. 40 cards. Finished | Not undone yet. No connection`,
        got: await other.run(),
      };
      await kill();
      other.connects();
      await start();
      yield {
        what: "the line of the run in the second tab",
        wanted: undone,
        got: await lookFor(other.run, undone),
      };
      yield await hasStatus("what the second tab says", other, "Saved");
      yield { what: "the list in the second tab", wanted: fiveStay, got: await other.kept() };
      await other.sets("Find a stage", 19);
      await other.sets("Find a stage", 20);
      yield await hasStatus(
        "what it says once the edits behind its undo are saved",
        other,
        "Saved",
      );
      await kill();
      const reopened = await log();
      yield {
        what: "the undo in the log",
        wanted: "1 undo, then edit, edit",
        got: undosIn(reopened),
      };
      yield* afterUndo(reopened);
      yield {
        what: "the reconnected second tab after undo",
        wanted: inWords(weeksIn(reopened)),
        got: inWords(await other.weeks()),
      };
      await start();
    },
  },
  {
    name: "a late change of the run arrives",
    async *play(stage) {
      const { log, ann, kill, start, printed, cutOff, isSurelyLate, slowDown } = stage;

      if (isSurelyLate) {
        await kill();

        const afterStart = (await log()).length + 2;

        await slowDown(afterStart, afterStart + 100);
        await start();
      }

      yield await hasStatus("what her page says after a new start", ann, "Saved");
      yield* endsTooSoon(stage, "Stop", "was stopped on the page");
      await ann.clicks("Undo");
      yield* isBack(stage);
      yield* endsTooSoon(stage, "Undo", "was undone");
      yield* isBack(stage);
      yield {
        what: "what the agent says when it is cut off",
        wanted: "twice",
        got: printed().split(cutOff).length === 3 ? "twice" : printed(),
      };
      await kill();
      yield {
        what: "the undos in the log",
        wanted: "3 undo, then nothing",
        got: undosIn(await log()),
      };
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
