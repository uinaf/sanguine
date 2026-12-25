import { caseOf, storyOf } from "../case.ts";
import type { Case } from "../case.ts";
import { dragsModel } from "./model.ts";
import type { Config, Guard } from "./state.ts";
import { dragsStories } from "./stories.ts";

type Input = Partial<Omit<Config, "without">>;

const configOf = (input: Input, without: ReadonlyArray<Guard>): Config => ({
  acts: ["drag", "drag", "drop", "drag", "drag", "drop"],
  refused: [],
  ...{ canLeave: false, drop: 0 },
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
const endsLast: Input = { acts: ["drag", "drop", "drag", "let go"] };
const dropsAndEnds: Input = { acts: ["drag", "drop", "let go", "drag", "drop"] };
const endsAndDrops: Input = { acts: ["drag", "let go", "drop"] };

const everything: Input = {
  acts: ["drag", "drop", "drag", "let go", "drag", "drop"],
  refused: [2],
  ...{ canLeave: true, drop: 1 },
};

export const dragsCases: ReadonlyArray<Case> = [
  holds("holds", {}, [1288, 3131]),
  holds("a drag that ends without a drop", letsGo, [3133, 7883]),
  holds("the last drag ends without a drop", endsLast, [210, 435]),
  holds("a page says the end after its drop", dropsAndEnds, [400, 881]),
  holds("a page says the end before its drop", { ...endsAndDrops, refused: [1] }, [35, 60]),
  holds("the person leaves", { canLeave: true }, [4075, 10_625]),
  holds("the first drop is refused", { refused: [1] }, [1095, 2461]),
  holds("everything together", everything, [6678, 21_208]),
  breaks("a place waits longer than its drop", ["an edit takes out what waits"]),
  breaks("a drag stays after its entry", ["the entry of a drag ends it"]),
  breaks("an older entry ends the next drag", ["an entry from before the drag does not end it"]),
  breaks("an end comes before the drop", ["an end waits for the drop"], dropsAndEnds),
  breaks("a refused drop leaves its drag", ["a refused drop ends its drag"], { refused: [2] }),
  breaks("a drag of somebody who left", ["the drags of a page that leaves end"], {
    canLeave: true,
  }),
  breaks("a reader misses the end", ["a reader that missed a round starts again"], endsLast),
  breaks("a drag outlives a connection", ["a new connection begins without drags"], {
    ...endsLast,
    drop: 1,
  }),
];
