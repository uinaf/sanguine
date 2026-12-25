import { caseOf, storyOf } from "../case.ts";
import type { Case } from "../case.ts";
import { dragsModel } from "./model.ts";
import type { Config, Guard } from "./state.ts";
import { dragsStories } from "./stories.ts";

type Input = Partial<Omit<Config, "without">>;

const configOf = (input: Input, without: ReadonlyArray<Guard>): Config => ({
  acts: ["drag", "drag", "drop", "drag", "drag", "drop"],
  refused: [],
  ...{ canLeave: false, sendsAll: false, showsToLate: false },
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
    model: dragsModel(configOf(input, [])),
    guarded: dragsModel(configOf(input, [])),
    expected: { tag: "holds", states, steps },
    mustEnd: true,
  });

const breaks = (name: string, without: ReadonlyArray<Guard>, input: Input = {}): Case =>
  caseOf({
    name,
    model: dragsModel(configOf(input, without)),
    guarded: dragsModel(configOf(input, [])),
    expected: storyOf(dragsStories, name),
    without,
  });

const letsGo: Input = { acts: ["drag", "drop", "drag", "drag", "let go", "drag", "drop"] };

export const dragsCases: ReadonlyArray<Case> = [
  holds("holds", {}, [866, 2109]),
  holds("a drag that ends without a drop", letsGo, [2369, 5946]),
  holds("the person leaves", { canLeave: true }, [1736, 4739]),
  holds("the first drop is refused", { refused: [1] }, [471, 1145]),
  holds(
    "the last drop is refused, and the person leaves",
    { refused: [2], canLeave: true },
    [1628, 4463],
  ),
  holds("every drag goes out", { sendsAll: true }, [653, 1602]),
  holds("a drag goes to a reader that is behind", { showsToLate: true }, [866, 2160]),
  breaks("a drag waits longer than its drop", ["an edit takes the waiting drag out"]),
  breaks("a drag stays after its entry", ["the entry of a drag ends it"]),
  breaks("an older entry ends the next drag", ["an entry from before the drag does not end it"]),
  breaks("a drag of somebody who left", ["a drag without news ends"], { canLeave: true }),
];
