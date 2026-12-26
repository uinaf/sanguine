import { createHash } from "node:crypto";

import { expect, test } from "vite-plus/test";

import {
  encodeCoreInput,
  encodeCoreOutput,
  encodeEntry,
  Fault,
} from "../../../model/src/messages.ts";
import {
  maxNativeArgBytes,
  maxNativeArgFiles,
  maxShardTapeBytes,
  releaseSentEdits,
} from "../limits.ts";
import {
  checkTape,
  checkTargets,
  nativeArgBatches,
  parseMeta,
  parsePlan,
  parseSlice,
  sliceShards,
  validatePlan,
} from "../shards.ts";
import type { Meta, Plan, PlanShard } from "../shards.ts";
import { inspectTape } from "../tape.ts";

const u32 = (value: number): Uint8Array => {
  const bytes = new Uint8Array(4);
  new DataView(bytes.buffer).setUint32(0, value, true);

  return bytes;
};

const encodeInput = (value: Parameters<typeof encodeCoreInput>[0]): Uint8Array => {
  const encoded = encodeCoreInput(value);

  if (!encoded.ok) {
    throw new Error(`input encode failed: ${encoded.refusal.reason} in ${encoded.refusal.field}`);
  }

  return encoded.bytes;
};

const encodeOutput = (value: Parameters<typeof encodeCoreOutput>[0]): Uint8Array => {
  const encoded = encodeCoreOutput(value);

  if (!encoded.ok) {
    throw new Error(`output encode failed: ${encoded.refusal.reason} in ${encoded.refusal.field}`);
  }

  return encoded.bytes;
};

const proposal = {
  sender: { id: "a" },
  oldestOpenEdit: 1,
  edit: {
    clientId: "a",
    number: 1,
    digest: new Uint8Array(32),
    changes: [],
    run: 0,
    countsIn: "",
    madeIn: "m",
    madeAt: 0,
    random: new Uint8Array(16),
  },
};

const decideInput = encodeInput({
  kind: {
    case: "decide",
    value: { proposals: [proposal], savedAt: 1000, heldIds: [] },
  },
});

const decideOutput = encodeOutput({
  kind: {
    case: "toStore",
    value: {
      expectedHead: 0,
      entries: [],
      decided: [{ clientId: "a", editNumber: 1, position: 0 }],
    },
  },
});

const quietInput = encodeInput({ kind: { case: "stored", value: { head: 1 } } });
const quietOutput = encodeOutput({ kind: { case: "done", value: {} } });

type StoryInput = {
  readonly seed: number;
  readonly headerSentEdits: number;
  readonly cores: ReadonlyArray<{
    readonly role: "comparison" | "probe";
    readonly steps: ReadonlyArray<{ readonly input: Uint8Array; readonly output: Uint8Array }>;
  }>;
};

const makeTape = (stories: ReadonlyArray<StoryInput>): Uint8Array => {
  const chunks: Array<Uint8Array> = [Uint8Array.of(0x53, 0x47, 0x54, 0x32)];

  for (const story of stories) {
    const pieces: Array<Uint8Array> = [];
    let pieceCount = 0;

    const addPiece = (bytes: Uint8Array): number => {
      const index = pieceCount;
      pieceCount += 1;
      pieces.push(Uint8Array.of(4), u32(bytes.length), bytes);

      return index;
    };

    const cores: Array<Uint8Array> = [];

    for (const core of story.cores) {
      const records: Array<Uint8Array> = [Uint8Array.of(core.role === "comparison" ? 2 : 5)];

      for (const step of core.steps) {
        records.push(Uint8Array.of(3), u32(addPiece(step.input)), u32(addPiece(step.output)));
      }

      cores.push(...records);
    }

    chunks.push(Uint8Array.of(1), u32(story.seed), u32(story.headerSentEdits), ...pieces, ...cores);
  }

  return Buffer.concat(chunks);
};

const shardOf = (overrides: Partial<PlanShard> = {}): PlanShard => ({
  id: "s",
  seedStart: 1,
  stories: 1,
  steps: 1,
  ...overrides,
});

const metaFor = (tape: Uint8Array, shard: PlanShard, overrides: Partial<Meta> = {}): Meta => {
  const info = inspectTape(tape);
  const stories = info.ok ? info.info.stories : [];
  const steps = info.ok ? info.info.steps.length : 0;

  return parseMeta(
    JSON.stringify({
      schema: "sanguine-tape-meta/3",
      shard: shard.id,
      seedStart: shard.seedStart,
      stories: shard.stories,
      stepsPerStory: shard.steps,
      sentEdits: stories.reduce((sum, story) => sum + story.sentEdits, 0),
      takenEdits: 0,
      savedEdits: 0,
      editEntries: 0,
      savedAnswers: 0,
      replayedSavedAnswers: 0,
      probeSteps: 0,
      tapeSteps: steps,
      tapeBytes: tape.byteLength,
      tapeDigest: createHash("sha256").update(tape).digest("hex"),
      coreDigest: "0".repeat(64),
      sourceDigest: "0".repeat(64),
      modelDigest: "0".repeat(64),
      commit: "test",
      seconds: 0,
      inputs: 0,
      changes: 0,
      counts: {},
      ...overrides,
    }),
  );
};

const planOf = (shards: ReadonlyArray<PlanShard> = [shardOf()]): Plan =>
  parsePlan(
    JSON.stringify({
      schema: "sanguine-tape-plan/2",
      commit: "test",
      scope: "pilot",
      targetSentEdits: 1,
      shards,
    }),
  );

test("plans distinguish pilot success from the 100M release threshold", () => {
  const pilot = planOf();

  expect(validatePlan(pilot)).toEqual([]);

  const lowRelease = { ...pilot, scope: "release" as const, targetSentEdits: releaseSentEdits - 1 };
  const errors = validatePlan(lowRelease);

  expect(errors.some((error) => error.includes("release plan needs target sent edits"))).toBe(true);
  expect(() => parsePlan(JSON.stringify(lowRelease))).toThrow(
    "release plan needs target sent edits",
  );

  const release = { ...pilot, scope: "release" as const, targetSentEdits: releaseSentEdits };

  expect(validatePlan(release)).toEqual([]);
});

test("plan validation rejects duplicates, bad seeds and overlap, and slices cover every shard once", () => {
  const plan = planOf([shardOf({ id: "a", seedStart: 1 }), shardOf({ id: "b", seedStart: 2 })]);
  const [firstShard, secondShard] = plan.shards;

  if (firstShard === undefined || secondShard === undefined) {
    throw new Error("the plan test needs two shards");
  }

  expect(
    validatePlan({ ...plan, shards: [firstShard, firstShard] }).some((error) =>
      error.includes("duplicate shard id"),
    ),
  ).toBe(true);
  expect(
    validatePlan({ ...plan, shards: [firstShard, { ...firstShard, id: "overlap" }] }).some(
      (error) => error.includes("share seeds"),
    ),
  ).toBe(true);
  expect(
    validatePlan({ ...plan, shards: [{ ...firstShard, seedStart: -1 }] }).some((error) =>
      error.includes("bad start seed"),
    ),
  ).toBe(true);
  expect(
    validatePlan({
      ...plan,
      shards: [{ ...firstShard, seedStart: 2 ** 32 - 1, stories: 2 }],
    }).some((error) => error.includes("runs past the last seed")),
  ).toBe(true);
  expect(secondShard.seedStart).toBe(2);

  for (let count = 2; count <= 5; count += 1) {
    const seen = new Map<string, number>();

    for (let index = 0; index < count; index += 1) {
      for (const shard of sliceShards(plan.shards, parseSlice(`${index}/${count}`))) {
        seen.set(shard.id, (seen.get(shard.id) ?? 0) + 1);
      }
    }

    expect(plan.shards.every((shard) => seen.get(shard.id) === 1)).toBe(true);
  }

  for (const bad of ["3/2", "a/b", "-1/2", "1/0", "1"]) {
    expect(() => parseSlice(bad)).toThrow();
  }
});

test("native argument batches stay within the file and byte limits", () => {
  const files = Array.from(
    { length: 150 },
    (_, index) => `/tmp/tape-shards/${String(index).padStart(4, "0")}-${"x".repeat(80)}.tape`,
  );

  const batches = nativeArgBatches(files);
  const flat = batches.flat();

  expect(batches.length).toBeGreaterThan(1);
  expect(batches.every((batch) => batch.length > 0 && batch.length <= maxNativeArgFiles)).toBe(
    true,
  );
  expect(
    batches.every(
      (batch) => batch.reduce((sum, file) => sum + file.length + 1, 0) <= maxNativeArgBytes,
    ),
  ).toBe(true);
  expect(flat).toEqual(files);
  expect(() => nativeArgBatches(["é".repeat(maxNativeArgBytes / 2)])).toThrow("argument");
});

test("sent proposals include the untaken tail and exclude malformed inputs", () => {
  const input = encodeInput({
    kind: {
      case: "decide",
      value: { proposals: [proposal, proposal], savedAt: 1000, heldIds: [] },
    },
  });

  const tape = makeTape([
    {
      seed: 1,
      headerSentEdits: 2,
      cores: [
        {
          role: "comparison",
          steps: [
            { input, output: decideOutput },
            { input: Uint8Array.of(255), output: quietOutput },
          ],
        },
      ],
    },
  ]);

  const shard = shardOf();
  const checked = checkTape(tape, metaFor(tape, shard, { takenEdits: 1 }), shard);
  expect(checked.recordedSentEdits).toBe(2);
  expect(checked.recordedTakenEdits).toBe(1);
  expect(checked.repeatedSubmissions).toBe(1);
  expect(checked.errors).toEqual([]);
  expect(checkTape(tape, metaFor(tape, shard, { takenEdits: 2 }), shard).errors).toContain(
    "meta s reports 2 taken edits from coverage, recorded decisions took 1",
  );
});

test("a submitted batch cannot advance release past its taken prefix", () => {
  const plan = { ...planOf(), scope: "release" as const, targetSentEdits: 100_000_000 };
  expect(checkTargets(plan, 100_000_000, 99_999_999)).toEqual([
    "release tapes hold 99999999 taken edits, below 100000000",
  ]);
  expect(checkTargets(plan, 100_000_001, 100_000_000)).toEqual([]);
});

test("faults take no proposals and a corrupt decision reply fails the gate", () => {
  const shard = shardOf();

  const check = (output: Uint8Array) => {
    const tape = makeTape([
      {
        seed: 1,
        headerSentEdits: 1,
        cores: [{ role: "comparison", steps: [{ input: decideInput, output }] }],
      },
    ]);

    return checkTape(tape, metaFor(tape, shard), shard);
  };

  const fault = check(encodeOutput({ kind: { case: "fault", value: Fault.batchOpen } }));
  expect(fault.errors).toEqual([]);
  expect(fault.recordedSentEdits).toBe(1);
  expect(fault.recordedTakenEdits).toBe(0);
  expect(check(Uint8Array.of(255)).errors.join()).toContain("unreadable decision output");
});

const saved = (clientId: string, position: number) => ({
  clientId,
  editNumber: 1,
  outcome: { case: "saved" as const, value: { position } },
});

test("SPEC 10: A1, B1, A1 again confirm two entries and return three saved answers", () => {
  const entries = ["A", "B"].map((clientId) => {
    const encoded = encodeEntry({
      format: 5,
      writers: [],
      savedAt: 1000,
      kind: {
        case: "edit",
        value: {
          clientId,
          number: 1,
          digest: new Uint8Array(32),
          oldestOpenEdit: 1,
          changes: [],
        },
      },
    });

    if (!encoded.ok) {
      throw new Error(encoded.refusal.reason);
    }

    return encoded.bytes;
  });

  const step = {
    input: encodeInput({ kind: { case: "stored", value: { head: 2 } } }),
    output: encodeOutput({
      kind: {
        case: "released",
        value: {
          answers: [saved("A", 1), saved("B", 2), saved("A", 1)],
          toSend: { after: 0, entries },
        },
      },
    }),
  };

  const tape = makeTape([
    {
      seed: 1,
      headerSentEdits: 0,
      cores: [
        { role: "comparison", steps: [step] },
        { role: "probe", steps: [step] },
      ],
    },
  ]);

  const shard = shardOf();

  const meta = metaFor(tape, shard, {
    savedEdits: 2,
    editEntries: 2,
    savedAnswers: 3,
    replayedSavedAnswers: 1,
    probeSteps: 1,
    counts: { "answer saved": 3 },
  });

  expect(checkTape(tape, meta, shard).errors).toEqual([]);

  for (const field of [
    "savedEdits",
    "editEntries",
    "savedAnswers",
    "replayedSavedAnswers",
    "probeSteps",
  ]) {
    expect(checkTape(tape, { ...meta, [field]: -1 }, shard).errors.join()).toContain(field);
  }
});

test("gate counts decide proposals in main comparison cores and excludes probe cores", () => {
  const shard = shardOf();

  const tape = makeTape([
    {
      seed: 1,
      headerSentEdits: 1,
      cores: [
        {
          role: "comparison",
          steps: [{ input: decideInput, output: decideOutput }],
        },
        {
          role: "probe",
          steps: [{ input: decideInput, output: decideOutput }],
        },
      ],
    },
  ]);

  const checked = checkTape(tape, metaFor(tape, shard, { takenEdits: 1, probeSteps: 1 }), shard);

  expect(checked.errors).toEqual([]);
  expect(checked.recordedSentEdits).toBe(1);
  expect(checked.recordedTakenEdits).toBe(1);

  const probeOnly = makeTape([
    {
      seed: 1,
      headerSentEdits: 0,
      cores: [
        { role: "comparison", steps: [{ input: quietInput, output: quietOutput }] },
        { role: "probe", steps: [{ input: decideInput, output: decideOutput }] },
      ],
    },
  ]);

  const probeChecked = checkTape(probeOnly, metaFor(probeOnly, shard, { probeSteps: 1 }), shard);

  expect(probeChecked.errors).toEqual([]);
  expect(probeChecked.recordedSentEdits).toBe(0);
});

test("gate refuses an inflated story header and meta together", () => {
  const shard = shardOf();

  const tape = makeTape([
    {
      seed: 1,
      headerSentEdits: 2,
      cores: [{ role: "comparison", steps: [{ input: decideInput, output: decideOutput }] }],
    },
  ]);

  const checked = checkTape(tape, metaFor(tape, shard), shard);

  expect(
    checked.errors.some((error) =>
      error.includes("header says 2 sent edits, recorded decision inputs hold 1"),
    ),
  ).toBe(true);
  expect(
    checked.errors.some((error) =>
      error.includes("meta s says 2 sent edits, recorded decision inputs hold 1"),
    ),
  ).toBe(true);
});

test("gate refuses a zero-step story", () => {
  const shard = shardOf();
  const tape = makeTape([{ seed: 1, headerSentEdits: 0, cores: [] }]);
  const checked = checkTape(tape, metaFor(tape, shard), shard);

  expect(checked.errors.some((error) => error.includes("has no steps"))).toBe(true);
});

test("gate refuses a shard over the byte limit", () => {
  const shard = shardOf();

  const tape = makeTape([
    {
      seed: 1,
      headerSentEdits: 1,
      cores: [{ role: "comparison", steps: [{ input: decideInput, output: decideOutput }] }],
    },
  ]);

  const checked = checkTape(
    tape,
    metaFor(tape, shard, { tapeBytes: maxShardTapeBytes + 1 }),
    shard,
  );

  expect(checked.errors.some((error) => error.includes("over the shard limit"))).toBe(true);
});
