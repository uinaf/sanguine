import { caseOf, storyOf } from "../case.ts";
import type { Case } from "../case.ts";
import { readersModel } from "./model.ts";
import type { Config, Guard } from "./state.ts";
import { readersStories } from "./stories.ts";

type Input = Partial<Omit<Config, "without">>;

const configOf = (input: Input, without: ReadonlyArray<Guard>): Config => ({
  entries: [[1], [2, 2, 2], [1]],
  ...{ savedAt: 3, refusedAt: 2, window: 4, network: 2, confirmAfter: 2 },
  ...{ drop: 0, removal: 0, lie: 0, endsOnLie: true },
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
    model: readersModel(configOf(input, [])),
    guarded: readersModel(configOf(input, [])),
    expected: { tag: "holds", states, steps },
    mustEnd: true,
  });

const breaks = (
  name: string,
  without: ReadonlyArray<Guard>,
  input: Input = {},
  right: Input = input,
): Case =>
  caseOf({
    name,
    model: readersModel(configOf(input, without)),
    guarded: readersModel(configOf(right, [])),
    expected: storyOf(readersStories, name),
    without,
  });

const faults: Input = { drop: 1, removal: 1, lie: 1 };

export const readersCases: ReadonlyArray<Case> = [
  holds("holds", {}, [161, 315]),
  holds("a lost connection, a removal and a lie", faults, [12_703, 40_075]),
  holds("two lost connections", { ...faults, drop: 2 }, [21_175, 72_330]),
  holds("two large entries", { ...faults, entries: [[2, 2, 2], [1], [2, 2]] }, [14_062, 45_066]),
  holds("a page that confirms each part", { ...faults, confirmAfter: 1 }, [15_955, 51_333]),
  holds(
    "nobody checks if a confirmation is too high",
    { ...faults, endsOnLie: false },
    [14_246, 44_402],
  ),
  breaks("no window", ["the server sends no more than the window"]),
  breaks("only the confirmation counts", ["a socket that is full gets nothing"], { lie: 1 }),
  breaks("`saved` waits behind a large entry", ["a saved edit is told before the next part"]),
  breaks("a refusal goes at once", ["a refusal waits for the entries before it"]),
  breaks("the right counts for all parts", ["the right to read is checked before each part"], {
    removal: 1,
  }),
  breaks("a page goes on in the middle", ["a page goes on after its last whole entry"], {
    drop: 1,
  }),
  breaks("a page confirms too late for its window", [], { window: 2, confirmAfter: 4 }, {}),
  breaks("a part of more than half a window", [], { entries: [[1], [4], [1]] }, {}),
];
