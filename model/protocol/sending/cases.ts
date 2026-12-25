import { caseOf, storyOf } from "../case.ts";
import type { Case } from "../case.ts";
import { sendingModel } from "./model.ts";
import type { Config, Guard } from "./state.ts";
import { sendingStories } from "./stories.ts";

type Input = Partial<Omit<Config, "without">>;

const configOf = (input: Input, without: ReadonlyArray<Guard>): Config => ({
  clicks: ["change", "change", "change", "change"],
  ...{ places: 2, morePlaces: 1, drop: 0, othersUndo: 0 },
  ...input,
  without: new Set(without),
});

const holds = (
  name: string,
  input: Input,
  [states, steps]: readonly [states: number, steps: number],
): Case =>
  caseOf({
    name,
    model: sendingModel(configOf(input, [])),
    guarded: sendingModel(configOf(input, [])),
    expected: { tag: "holds", states, steps },
    mustEnd: true,
  });

const breaks = (name: string, without: ReadonlyArray<Guard>, input: Input = {}): Case =>
  caseOf({
    name,
    model: sendingModel(configOf(input, without)),
    guarded: sendingModel(configOf(input, [])),
    expected: storyOf(sendingStories, name),
    without,
  });

const agent: Input = { clicks: ["change", "change", "change", "finished"] };
const stops: Input = { clicks: ["change", "change", "change", "stop"] };
const undoes: Input = { clicks: ["change", "change", "change", "undo", "change"] };
const both: Input = { clicks: ["change", "change", "change", "stop", "undo", "change"] };
const faults: Input = { drop: 1, othersUndo: 1 };

export const sendingCases: ReadonlyArray<Case> = [
  holds("an agent finishes while changes wait", { ...agent, drop: 2 }, [204, 427]),
  holds("a person stops a run while changes wait", { ...stops, ...faults }, [1005, 2015]),
  holds("a person undoes a run while changes wait", { ...undoes, ...faults }, [800, 1893]),
  holds("a stop and then an undo", { ...both, ...faults }, [3799, 8967]),
  breaks("no limit", ["a page has a limit for edits on their way"]),
  breaks("a stop keeps its turn", ["a stop goes before waiting edits"], stops),
  breaks("a stop waits for a place", ["a stop needs none of the places for edits"], stops),
  breaks("`finished` overtakes changes", ["an agent's own end keeps its turn"], agent),
  breaks("an undo overtakes changes", ["an undo keeps its turn"], undoes),
  breaks("only an answer frees a place", ["what is done gives its place back at once"], {
    clicks: ["undo", "change"],
    othersUndo: 1,
  }),
];
