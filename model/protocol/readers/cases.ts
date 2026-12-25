import { caseOf, storyOf } from "../case.ts";
import type { Case } from "../case.ts";
import { readersModel } from "./model.ts";
import type { Config, Guard } from "./state.ts";
import { readersStories } from "./stories.ts";

type Input = Partial<Omit<Config, "without">>;

const configOf = (input: Input, without: ReadonlyArray<Guard>): Config => ({
  entries: [[1], [2, 2, 2], [1]],
  ...{ savedAt: 3, refusedAt: 2, window: 4, network: 2, markAfter: 2 },
  ...{ drop: 0, removal: 0, lie: 0 },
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
  holds("holds", {}, [205, 407]),
  holds("a lost connection, a removal and a lie", faults, [13_953, 48_181]),
  holds("two lost connections", { ...faults, drop: 2 }, [23_273, 86_491]),
  holds("two lies", { ...faults, lie: 2 }, [87_250, 327_121]),
  holds("two large entries", { ...faults, entries: [[2, 2, 2], [1], [2, 2]] }, [13_879, 47_976]),
  holds("a mark after each part", { ...faults, markAfter: 1 }, [19_818, 68_216]),
  breaks("no window", ["the server sends no more than the window"]),
  breaks("a page guesses a mark", ["nobody can guess a mark"], { lie: 1 }),
  breaks("two tabs have the same marks", ["each connection has marks of its own"], { lie: 1 }),
  breaks("`saved` waits behind a large entry", ["a saved edit is told before the next part"]),
  breaks("a refusal goes at once", ["a refusal waits for the entries before it"]),
  breaks("the right counts for all parts", ["the right to read is checked before each part"], {
    removal: 1,
  }),
  breaks("a page goes on in the middle", ["a page goes on after its last whole entry"], {
    drop: 1,
  }),
  breaks("a mark comes too late for its window", [], { markAfter: 4 }, {}),
  breaks("a part of more than half a window", [], { entries: [[1], [4], [1]] }, {}),
];
