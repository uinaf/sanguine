import { caseOf, storyOf } from "../case.ts";
import type { Case } from "../case.ts";
import { roomModel } from "./model.ts";
import type { RoomPromise } from "./promises.ts";
import type { Budget, Config, Guard } from "./state.ts";
import { roomStories } from "./stories.ts";

const quiet: Budget = {
  crash: 0,
  takeover: 0,
  lostAnswer: 0,
  copy: 0,
  failure: 0,
  tooLarge: 0,
  drop: 0,
  refusal: 0,
};

const oneOfEach: Budget = { ...quiet, crash: 1, takeover: 1, lostAnswer: 1, copy: 1 };

const crashAndTakeover: Budget = { ...quiet, crash: 1, takeover: 1 };

const common: Config = {
  edits: { Ann: 1, Bo: 1 },
  budget: oneOfEach,
  cutoff: "none",
  cutoffIn: "log",
  checks: ["fence", "sameBatch", "closed", "head"],
  without: new Set(),
};

const twoEdits: Partial<Config> = {
  edits: { Ann: 2, Bo: 0 },
  budget: { ...oneOfEach, refusal: 1 },
};

const inJournal = (cutoff: Config["cutoff"]): Partial<Config> => ({ cutoff, cutoffIn: "journal" });

const holds = (
  name: string,
  config: Partial<Config>,
  [states, steps]: readonly [states: number, steps: number],
  options: { isWide?: boolean; mustEnd?: boolean } = {},
): Case => {
  const model = roomModel({ ...common, ...config });

  return caseOf({
    name,
    model,
    guarded: model,
    expected: { tag: "holds", states, steps },
    without: [...(config.without ?? [])],
    ...options,
  });
};

const breaks = (
  name: string,
  without: ReadonlyArray<Guard>,
  config: Partial<Config> = {},
  watched: ReadonlyArray<RoomPromise> | null = null,
  options: { isWide?: boolean; mustEnd?: boolean } = {},
): Case => {
  const whole = { ...common, ...config };

  return caseOf({
    name,
    model: roomModel({ ...whole, without: new Set(without) }, watched),
    guarded: roomModel({ ...whole, checks: common.checks }, watched),
    watchedWhole: roomModel({ ...whole, without: new Set(without) }),
    expected: storyOf(roomStories, name),
    without,
    ...options,
  });
};

const wide = { isWide: true };
const wideToTheEnd = { isWide: true, mustEnd: true };

const thereAndBack: Budget = { ...quiet, takeover: 1, lostAnswer: 1, drop: 2 };

const onlyAnn: Partial<Config> = { edits: { Ann: 1, Bo: 0 } };

const annWith = (budget: Partial<Budget>): Partial<Config> => ({
  ...onlyAnn,
  budget: { ...thereAndBack, ...budget },
});

const allGuards: ReadonlyArray<Case> = [
  holds("one crash", { budget: { ...quiet, crash: 1 } }, [1633, 3932], { mustEnd: true }),
  holds("one of each fault", {}, [127_402, 442_834], { mustEnd: true }),
  holds(
    "one of each fault, and a refusal",
    { budget: { ...oneOfEach, refusal: 1 } },
    [295_671, 1_032_952],
  ),
  holds("two edits of one person", twoEdits, [198_598, 699_960]),
  holds("a refusal, there and back", annWith({ crash: 1, refusal: 1 }), [228_824, 801_113], {
    mustEnd: true,
  }),
  holds("the journal fails, there and back", annWith({ failure: 1 }), [14_229, 41_682], {
    mustEnd: true,
  }),
  holds("a batch is too large, there and back", annWith({ tooLarge: 1 }), [24_119, 72_554], {
    mustEnd: true,
  }),
  holds(
    "a batch is always too large",
    { ...onlyAnn, budget: { ...quiet, crash: 1, lostAnswer: 1, copy: 1, tooLarge: Infinity } },
    [1542, 2780],
    { mustEnd: true },
  ),
  holds(
    "the journal fails twice, there and back",
    annWith({ crash: 1, failure: 2 }),
    [365_850, 1_362_157],
    wideToTheEnd,
  ),
  holds(
    "two batches are too large, there and back",
    annWith({ crash: 1, tooLarge: 2 }),
    [541_941, 2_008_707],
    wideToTheEnd,
  ),
  holds(
    "a batch is always too large, there and back",
    annWith({ crash: 1, copy: 1, tooLarge: Infinity }),
    [1_229_949, 5_214_384],
    wideToTheEnd,
  ),
  holds(
    "a lost connection and a refusal",
    { budget: { ...quiet, takeover: 1, lostAnswer: 1, drop: 1, refusal: 1 } },
    [60_966, 196_326],
    { mustEnd: true },
  ),
  holds(
    "the journal fails twice",
    { budget: { ...oneOfEach, failure: 2 } },
    [444_602, 1_620_624],
    wide,
  ),
  holds(
    "a Stop, a crash and a takeover",
    { cutoff: "stop", budget: crashAndTakeover },
    [209_565, 857_423],
  ),
  holds(
    "a removal, a crash and a takeover",
    { cutoff: "removal", budget: crashAndTakeover },
    [162_305, 674_868],
    { mustEnd: true },
  ),
  holds("a Stop", { cutoff: "stop" }, [2_083_400, 9_669_833], wide),
  holds("a removal", { cutoff: "removal" }, [1_695_532, 8_062_988], wideToTheEnd),
  holds("a Stop in the journal", inJournal("stop"), [679_534, 2_742_748], wide),
  holds("a removal in the journal", inJournal("removal"), [703_870, 2_752_792], wide),
  holds("a lost connection", { budget: { ...oneOfEach, drop: 1 } }, [917_690, 3_634_367], wide),
  holds("two crashes", { budget: { ...oneOfEach, crash: 2 } }, [869_002, 3_486_752], wideToTheEnd),
  holds("two takeovers", { budget: { ...oneOfEach, takeover: 2 } }, [736_072, 2_895_199], wide),
  holds(
    "two lost answers and two copies",
    { budget: { ...oneOfEach, lostAnswer: 2, copy: 2 } },
    [481_432, 1_782_547],
    wide,
  ),
  holds(
    "three edits without copies",
    { edits: { Ann: 2, Bo: 1 }, budget: { ...oneOfEach, copy: 0 } },
    [468_330, 1_837_792],
    wide,
  ),
  holds(
    "a Stop with two edits of Ann",
    { edits: { Ann: 2, Bo: 0 }, cutoff: "stop" },
    [1_589_243, 7_135_260],
    wide,
  ),
  holds(
    "a removal with two edits of Ann",
    { edits: { Ann: 2, Bo: 0 }, cutoff: "removal" },
    [1_315_443, 5_952_010],
    wide,
  ),
  holds(
    "three edits and a refusal",
    { edits: { Ann: 2, Bo: 1 }, budget: { ...oneOfEach, refusal: 1 } },
    [3_341_575, 13_658_049],
    wide,
  ),
  holds("three crashes", { budget: { ...oneOfEach, crash: 3 } }, [3_324_587, 14_612_639], wide),
  holds(
    "a removal in the journal with two crashes",
    { ...inJournal("removal"), budget: { ...oneOfEach, crash: 2 } },
    [4_755_004, 20_965_720],
    wide,
  ),
  holds("four edits", { edits: { Ann: 2, Bo: 2 } }, [8_647_877, 38_697_847], wide),
  holds(
    "a removal with two crashes",
    { cutoff: "removal", budget: { ...oneOfEach, crash: 2 } },
    [13_836_027, 73_914_146],
    wide,
  ),
  holds(
    "two of each fault",
    { budget: { ...oneOfEach, crash: 2, takeover: 2, lostAnswer: 2, copy: 2 } },
    [13_911_741, 62_923_879],
    wide,
  ),
  holds(
    "a Stop with two crashes",
    { cutoff: "stop", budget: { ...oneOfEach, crash: 2 } },
    [16_930_282, 89_185_378],
    wide,
  ),
];

const notNeeded: ReadonlyArray<Case> = [
  holds(
    "refusals leave at once, and nobody loses a connection",
    {
      budget: { ...oneOfEach, refusal: 1 },
      without: new Set<Guard>(["a refusal waits for the journal"]),
    },
    [238_739, 814_652],
  ),
  holds(
    "unavailable is a refusal, and nobody loses a connection",
    {
      budget: { ...oneOfEach, failure: 2 },
      without: new Set<Guard>(["unavailable refuses nothing"]),
    },
    [438_193, 1_525_759],
    wide,
  ),
  holds(
    "the journal does not know its last batch",
    { without: new Set<Guard>(["the journal knows its last batch"]) },
    [127_402, 442_834],
  ),
  holds(
    "an owner guesses that its batch is stored",
    {
      without: new Set<Guard>([
        "the journal knows its last batch",
        "an owner looks for its batch in the log",
      ]),
    },
    [127_402, 442_834],
  ),
  holds(
    "edits are taken in any order",
    {
      edits: { Ann: 2, Bo: 0 },
      without: new Set<Guard>(["edits are taken in order"]),
    },
    [138_860, 485_813],
  ),
];

const seenByPeople: ReadonlyArray<RoomPromise> = [
  "a saved edit is lost",
  "an edit is applied twice",
  "two people see two histories",
  "a refused edit is saved",
];

const twoServers: Partial<Config> = { budget: { ...oneOfEach, copy: 0 } };
const withRefusal: Partial<Config> = { budget: { ...oneOfEach, refusal: 1 } };
const withoutBo: Partial<Config> = { edits: { Ann: 2, Bo: 0 } };
const stop: Partial<Config> = { cutoff: "stop" };
const removal: Partial<Config> = { cutoff: "removal" };

const withoutGuards: ReadonlyArray<Case> = [
  breaks("no fence", ["the journal checks the fence"], {}, ["a late write is stored"]),
  breaks("no fence, as people see it", ["the journal checks the fence"], {}, seenByPeople),
  breaks(
    "no fence and no head",
    ["the journal checks the fence", "the journal checks the head"],
    twoServers,
    seenByPeople,
  ),
  breaks("no head", ["the journal checks the head"]),
  breaks("a batch that nobody knows again", [
    "the journal knows its last batch",
    "conflict is unknown",
  ]),
  breaks("saved before it is stored", ["an edit is saved only when it is stored"], {}, [
    "an edit is saved before it is stored",
  ]),
  breaks("saved before it is stored, and lost", ["an edit is saved only when it is stored"], {}, [
    "a saved edit is lost",
  ]),
  breaks("sent out before it is stored", ["an edit is saved only when it is stored"], {}, [
    "two people see two histories",
  ]),
  breaks("a timeout is a refusal", ["a timeout is unknown"]),
  breaks("a new batch while one is open", ["one batch is open at a time"], withRefusal),
  breaks("an edit that comes again is new", ["the server knows an edit that comes again"]),
  breaks("only the highest number", ["the server remembers exact numbers"], twoEdits),
  breaks("read, then claim", ["a new owner claims before it reads"]),
  breaks(
    "read, then claim, and no head",
    ["a new owner claims before it reads", "the journal checks the head"],
    { budget: crashAndTakeover },
  ),
  breaks("a server forgets its refusals", ["the server remembers its refusals"], {
    edits: { Ann: 1, Bo: 0 },
    budget: { ...quiet, drop: 1, refusal: 1 },
  }),
  breaks(
    "the server hears old connections",
    ["the server ignores old connections"],
    withRefusal,
    seenByPeople,
  ),
  breaks("the client hears old connections", ["the client ignores old connections"], withRefusal),
  breaks(
    "any order and only the highest number",
    ["edits are taken in order", "the server remembers exact numbers"],
    withoutBo,
  ),
  breaks("a Stop returns when it is sent", ["a cutoff returns only when stored"], stop),
  breaks("a Stop only in memory", ["a cutoff is an entry"], stop),
  breaks("a removal only in memory", ["a cutoff is an entry"], removal, [
    "an edit is saved after the cutoff returned",
  ]),
  breaks(
    "a Stop in the journal that nobody checks",
    ["the journal checks the closed door"],
    inJournal("stop"),
  ),
  breaks(
    "a removal in the journal that nobody checks",
    ["the journal checks the closed door"],
    inJournal("removal"),
    ["a removed person gets a later entry"],
  ),
  breaks("the door before the last batch", [], {
    ...inJournal("stop"),
    checks: ["fence", "closed", "sameBatch", "head"],
  }),
  breaks(
    "the door before the fence",
    [],
    { ...inJournal("stop"), checks: ["sameBatch", "closed", "fence", "head"] },
    null,
    wide,
  ),
  breaks("fenced is a refusal", ["fenced is unknown"]),
  breaks(
    "one failed attempt is a refusal",
    ["every attempt must fail before a refusal", "unavailable refuses nothing"],
    { budget: { ...oneOfEach, failure: 1 } },
  ),
  breaks(
    "one attempt that is too large is a refusal",
    ["every attempt must fail before a refusal"],
    annWith({ tooLarge: 1 }),
  ),
  breaks(
    "an old primary says that the claim holds",
    ["an old primary cannot answer `renew`"],
    annWith({ refusal: 1 }),
  ),
  breaks("a refusal leaves at once", ["a refusal waits for the journal"], annWith({ refusal: 1 })),
  breaks(
    "a server forgets a refusal that Ann has heard",
    ["the server keeps a refusal that the client has heard"],
    { ...onlyAnn, budget: { ...quiet, drop: 1, tooLarge: 1 } },
  ),
  breaks(
    "a repeated refusal leaves at once",
    ["a repeated refusal waits for the journal"],
    annWith({ refusal: 1 }),
  ),
  breaks(
    "a refusal goes to any connection",
    ["a refusal goes only to a connection that is older than the check"],
    annWith({ refusal: 1 }),
  ),
  breaks("unavailable is a refusal", ["unavailable refuses nothing"], annWith({ failure: 1 })),
  breaks(
    "too large is a refusal at once",
    ["too large waits for the journal"],
    annWith({ tooLarge: 1 }),
  ),
  breaks(
    "an unsure batch that is too large is sent for ever",
    ["an unsure batch that is too large ends the claim"],
    { ...onlyAnn, budget: { ...quiet, lostAnswer: 1, tooLarge: Infinity } },
    null,
    { mustEnd: true },
  ),
  breaks("a server never learns that it lost its claim", [
    "a server learns that it lost its claim",
  ]),
  breaks(
    "a client does not name its oldest open edit",
    ["a client names its oldest open edit"],
    twoEdits,
  ),
  breaks("a client does not send its open edits again", ["a client sends its open edits again"], {
    ...onlyAnn,
    budget: { ...quiet, drop: 1 },
  }),
  breaks("a removal refuses every open edit", ["a removed person hears the truth"], removal),
  breaks("entries in any order", ["entries are applied in order"]),
  breaks("a client goes back", ["a client never goes back"]),
  breaks("a removed person gets every entry", ["a removed person gets no later entry"], removal),
];

export const roomCases: ReadonlyArray<Case> = [...allGuards, ...notNeeded, ...withoutGuards];
