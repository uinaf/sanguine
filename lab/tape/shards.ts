import { link, mkdir, readFile, readdir, rename, rm, stat, writeFile } from "node:fs/promises";
import { dirname, join } from "node:path";

import {
  array,
  type InferOutput,
  literal,
  nullable,
  number,
  object,
  parse,
  picklist,
  record,
  string,
} from "valibot";

import { digest } from "../../tools/built.ts";
import { sha256 } from "./digest.ts";
import { artifactDigestForHost, buildDigest, verifyBuild } from "./identity.ts";
import type { BuildEvidence, SourceIdentity } from "./identity.ts";
import {
  maxNativeArgBytes,
  maxNativeArgFiles,
  maxShardTapeBytes,
  releaseSentEdits,
} from "./limits.ts";
import { decodeCoreInput, decodeCoreOutput, decodeEntry } from "../../model/src/messages.ts";
import { inspectTape } from "./tape.ts";

export const lastSeed = 2 ** 32 - 1;

export const hosts = ["native", "node", "workerd", "chromium", "firefox", "webkit"] as const;

export type Host = (typeof hosts)[number];

export const isHost = (value: string): value is Host => hosts.some((host) => host === value);

export const WrongSchema = object({
  seed: number(),
  core: number(),
  step: number(),
  why: string(),
});

export const PlanShardSchema = object({
  id: string(),
  seedStart: number(),
  stories: number(),
  steps: number(),
});

export const PlanSchema = object({
  schema: literal("sanguine-tape-plan/2"),
  commit: string(),
  scope: picklist(["pilot", "release"]),
  targetSentEdits: number(),
  shards: array(PlanShardSchema),
});

export const MetaSchema = object({
  schema: literal("sanguine-tape-meta/3"),
  shard: string(),
  seedStart: number(),
  stories: number(),
  stepsPerStory: number(),
  sentEdits: number(),
  takenEdits: number(),
  savedEdits: number(),
  editEntries: number(),
  savedAnswers: number(),
  replayedSavedAnswers: number(),
  probeSteps: number(),
  tapeSteps: number(),
  tapeBytes: number(),
  tapeDigest: string(),
  coreDigest: string(),
  sourceDigest: string(),
  modelDigest: string(),
  commit: string(),
  seconds: number(),
  inputs: number(),
  changes: number(),
  counts: record(string(), number()),
});

export const ResultSchema = object({
  schema: literal("sanguine-tape-result/2"),
  host: string(),
  hostVersion: string(),
  shard: string(),
  planDigest: string(),
  coreDigest: string(),
  tapeDigest: string(),
  sourceDigest: string(),
  modelDigest: string(),
  buildDigest: string(),
  artifactDigest: string(),
  stories: number(),
  sentEdits: number(),
  steps: number(),
  wrong: nullable(WrongSchema),
  seconds: number(),
});

export type PlanShard = InferOutput<typeof PlanShardSchema>;

export type Plan = InferOutput<typeof PlanSchema>;

export type Meta = InferOutput<typeof MetaSchema>;

export type Wrong = InferOutput<typeof WrongSchema>;

export type Result = InferOutput<typeof ResultSchema>;

const isWhole = (value: number, most = Number.MAX_SAFE_INTEGER, least = 0): boolean =>
  Number.isSafeInteger(value) && value >= least && value <= most;

const safeId = /^[A-Za-z0-9][A-Za-z0-9._-]*$/u;

export function validatePlan(plan: Plan): ReadonlyArray<string> {
  const errors: Array<string> = [];

  if (plan.commit.trim() === "") {
    errors.push("the plan names no commit");
  }

  if (!isWhole(plan.targetSentEdits, undefined, 1)) {
    errors.push("targetSentEdits must be a positive whole number");
  }

  if (plan.scope === "release" && plan.targetSentEdits < releaseSentEdits) {
    errors.push(`a release plan needs target sent edits of at least ${releaseSentEdits}`);
  }

  if (plan.shards.length === 0) {
    errors.push("the plan has no shards");
  }

  const ids = new Set<string>();
  const ranges: Array<{ id: string; from: number; to: number }> = [];

  for (const shard of plan.shards) {
    if (!safeId.test(shard.id)) {
      errors.push(`shard id "${shard.id}" is not a safe file name`);
    }

    if (ids.has(shard.id)) {
      errors.push(`duplicate shard id ${shard.id}`);
    }

    ids.add(shard.id);

    if (!isWhole(shard.seedStart, lastSeed)) {
      errors.push(`shard ${shard.id} has a bad start seed`);
    }

    if (!isWhole(shard.stories, 2 ** 31 - 1, 1)) {
      errors.push(`shard ${shard.id} needs at least one story`);
    }

    if (!isWhole(shard.steps, 2 ** 31 - 1, 1)) {
      errors.push(`shard ${shard.id} needs at least one step`);
    }

    if (
      isWhole(shard.seedStart, lastSeed) &&
      isWhole(shard.stories, 2 ** 31 - 1, 1) &&
      shard.seedStart + shard.stories - 1 <= lastSeed
    ) {
      ranges.push({ id: shard.id, from: shard.seedStart, to: shard.seedStart + shard.stories - 1 });
    } else {
      errors.push(`shard ${shard.id} runs past the last seed ${lastSeed}`);
    }
  }

  ranges.sort((left, right) => left.from - right.from);

  for (let index = 1; index < ranges.length; index += 1) {
    const before = ranges[index - 1];
    const after = ranges[index];

    if (before !== undefined && after !== undefined && before.to >= after.from) {
      errors.push(
        `shards ${before.id} and ${after.id} share seeds ${after.from} to ${Math.min(before.to, after.to)}`,
      );
    }
  }

  return errors;
}

export function parsePlan(text: string): Plan {
  const plan = parse(PlanSchema, JSON.parse(text));
  const errors = validatePlan(plan);

  if (errors.length > 0) {
    throw new Error(`the plan is not usable: ${errors.join("; ")}`);
  }

  return plan;
}

export const readPlan = async (file: string): Promise<Plan> =>
  parsePlan(await readFile(file, "utf8"));

export const planDigest = (plan: Plan): string =>
  sha256(
    JSON.stringify({
      schema: plan.schema,
      commit: plan.commit,
      targetSentEdits: plan.targetSentEdits,
      scope: plan.scope,
      shards: plan.shards.map(({ id, seedStart, stories, steps }) => ({
        id,
        seedStart,
        stories,
        steps,
      })),
    }),
  );

export const parseMeta = (text: string): Meta => parse(MetaSchema, JSON.parse(text));

export const readMeta = async (file: string): Promise<Meta> =>
  parseMeta(await readFile(file, "utf8"));

export const parseResult = (text: string): Result => parse(ResultSchema, JSON.parse(text));

export const tapePath = (dataDir: string, shard: string): string =>
  join(dataDir, "tapes", `${shard}.tape`);

export async function readTape(file: string) {
  if ((await stat(file)).size > maxShardTapeBytes) {
    throw new Error(`${file} is over the shard limit ${maxShardTapeBytes}`);
  }

  return readFile(file);
}

export const metaPath = (dataDir: string, shard: string): string =>
  join(dataDir, "meta", `${shard}.json`);

export const resultPath = (resultsDir: string, host: Host, shard: string): string =>
  join(resultsDir, host, `${shard}.json`);

export async function writeAtomic(file: string, content: string | Uint8Array): Promise<void> {
  const temp = `${file}.${process.pid}.${Date.now()}.tmp`;

  await mkdir(dirname(file), { recursive: true });
  await writeFile(temp, content);
  await rename(temp, file);
}

export type Slice = { readonly index: number; readonly count: number };

export const parseSlice = (text: string | undefined): Slice => {
  if (text === undefined) {
    return { index: 0, count: 1 };
  }

  const match = /^(\d+)\/(\d+)$/u.exec(text);

  if (match === null) {
    throw new Error(`slice "${text}" must look like k/n`);
  }

  const index = Number(match[1]);
  const count = Number(match[2]);

  if (!Number.isSafeInteger(index) || !Number.isSafeInteger(count) || count < 1 || index >= count) {
    throw new Error(`slice "${text}" needs 0 <= k < n and n >= 1`);
  }

  return { index, count };
};

export const sliceShards = <T>(shards: ReadonlyArray<T>, slice: Slice): Array<T> =>
  shards.filter((_, at) => at % slice.count === slice.index);

export const nativeArgBatches = (
  files: ReadonlyArray<string>,
  maxFiles = maxNativeArgFiles,
  maxBytes = maxNativeArgBytes,
): Array<Array<string>> => {
  const batches: Array<Array<string>> = [];
  let batch: Array<string> = [];
  let bytes = 0;

  for (const file of files) {
    const size = Buffer.byteLength(file) + 1;

    if (size > maxBytes) {
      throw new Error(`native argument needs ${size} bytes, over the limit ${maxBytes}`);
    }

    if (batch.length > 0 && (batch.length >= maxFiles || bytes + size > maxBytes)) {
      batches.push(batch);
      batch = [];
      bytes = 0;
    }

    batch.push(file);
    bytes += size;
  }

  if (batch.length > 0) {
    batches.push(batch);
  }

  return batches;
};

export type TapeCheck = {
  readonly errors: ReadonlyArray<string>;
  readonly recordedSentEdits: number;
  readonly recordedTakenEdits: number;
  readonly repeatedSubmissions: number;
};

export function checkTape(tape: Uint8Array, meta: Meta, shard: PlanShard): TapeCheck {
  const errors: Array<string> = [];
  const actualDigest = digest(tape);

  if (actualDigest !== meta.tapeDigest) {
    errors.push(`tape ${shard.id} is ${actualDigest}, not ${meta.tapeDigest}`);
  }

  if (tape.byteLength !== meta.tapeBytes) {
    errors.push(`tape ${shard.id} has ${tape.byteLength} bytes, not ${meta.tapeBytes}`);
  }

  if (tape.byteLength > maxShardTapeBytes) {
    errors.push(
      `tape ${shard.id} has ${tape.byteLength} bytes, over the shard limit ${maxShardTapeBytes}`,
    );
  }

  if (meta.tapeBytes > maxShardTapeBytes) {
    errors.push(
      `meta ${shard.id} names ${meta.tapeBytes} bytes, over the shard limit ${maxShardTapeBytes}`,
    );
  }

  const read = inspectTape(tape);

  if (!read.ok) {
    errors.push(`tape ${shard.id} cannot be read: ${read.why}`);

    return { errors, recordedSentEdits: 0, recordedTakenEdits: 0, repeatedSubmissions: 0 };
  }

  const { stories, steps } = read.info;

  if (stories.length !== shard.stories) {
    errors.push(`tape ${shard.id} has ${stories.length} stories, not the plan's ${shard.stories}`);
  }

  if (stories.length !== meta.stories) {
    errors.push(`tape ${shard.id} has ${stories.length} stories, not meta's ${meta.stories}`);
  }

  for (const [at, story] of stories.entries()) {
    const wanted = shard.seedStart + at;

    if (story.seed !== wanted) {
      errors.push(`tape ${shard.id} story ${at} has seed ${story.seed}, not ${wanted}`);
    }
  }

  const proposals = stories.map(() => 0);
  const comparisonSteps = stories.map(() => 0);
  let total = 0;
  let taken = 0;
  let repeatedSubmissions = 0;
  let savedEdits = 0;
  let editEntries = 0;
  let savedAnswers = 0;
  let replayedSavedAnswers = 0;
  let probeSteps = 0;
  let story = -1;
  const submitted = new Set<string>();

  for (const step of steps) {
    if (step.role === "probe") {
      probeSteps += 1;
    } else {
      comparisonSteps[step.story] = (comparisonSteps[step.story] ?? 0) + 1;
      const { offset, length } = step.input;
      const input = decodeCoreInput(tape.subarray(offset, offset + length));

      if (!input.ok || !["decide", "stored", "dropped"].includes(input.value.kind.case)) {
        continue;
      }

      const output = decodeCoreOutput(
        tape.subarray(step.output.offset, step.output.offset + step.output.length),
      );

      if (!output.ok) {
        errors.push(
          `tape ${shard.id} seed ${step.seed} core ${step.core} step ${step.step} has an unreadable decision output`,
        );
        continue;
      }

      const reply = output.value.kind;

      if (reply.case === "released") {
        const sent = reply.value.toSend;
        const positions = new Set<number>();

        if (sent) {
          const request = input.value.kind;

          if (
            request.case !== "stored" ||
            request.value.head !== sent.after + sent.entries.length
          ) {
            errors.push(`tape ${shard.id} has entries without a matching stored head`);
          }

          for (const [index, bytes] of sent.entries.entries()) {
            const entry = decodeEntry(bytes);

            if (
              !entry.ok ||
              entry.value.kind.case === "unknown" ||
              entry.value.kind.case === "accessEnded"
            ) {
              errors.push(`tape ${shard.id} has an invalid committed edit entry`);
              continue;
            }

            positions.add(sent.after + index + 1);
            savedEdits += 1;

            if (entry.value.kind.case === "edit") {
              editEntries += 1;
            }
          }
        }

        for (const { outcome } of reply.value.answers) {
          if (outcome.case === "saved") {
            savedAnswers += 1;

            if (!positions.delete(outcome.value.position)) {
              replayedSavedAnswers += 1;
            }
          }
        }

        if (positions.size) {
          errors.push(`tape ${shard.id} has a committed entry without a saved answer`);
        }
      }

      if (input.value.kind.case === "decide") {
        if (story !== step.story) {
          submitted.clear();
          story = step.story;
        }

        const batch = input.value.kind.value.proposals;
        const count = batch.length;
        proposals[step.story] = (proposals[step.story] ?? 0) + count;
        total += count;

        for (const { edit } of batch) {
          const key = JSON.stringify([
            edit.clientId,
            edit.number,
            Buffer.from(edit.digest).toString("hex"),
          ]);

          if (submitted.has(key)) {
            repeatedSubmissions += 1;
          }

          submitted.add(key);
        }

        if (reply.case === "fault") {
          continue;
        }

        const decided =
          reply.case === "toStore"
            ? reply.value.decided.length
            : reply.case === "released"
              ? reply.value.answers.length
              : 0;

        if (decided > count) {
          errors.push(
            `tape ${shard.id} seed ${step.seed} decided ${decided} of ${count} proposals`,
          );
        }

        taken += Math.min(decided, count);
      }
    }
  }

  for (const [at, story] of stories.entries()) {
    if ((comparisonSteps[at] ?? 0) === 0) {
      errors.push(
        `tape ${shard.id} story ${at} (seed ${story.seed}) has no steps of the main model comparison`,
      );
    }

    const counted = proposals[at] ?? 0;

    if (story.sentEdits !== counted) {
      errors.push(
        `tape ${shard.id} story ${at} header says ${story.sentEdits} sent edits, recorded decision inputs hold ${counted}`,
      );
    }
  }

  const sentEdits = stories.reduce((sum, story) => sum + story.sentEdits, 0);

  if (sentEdits !== meta.sentEdits) {
    errors.push(
      `meta ${shard.id} says ${meta.sentEdits} sent edits, tape headers say ${sentEdits}`,
    );
  }

  if (total !== meta.sentEdits) {
    errors.push(
      `meta ${shard.id} says ${meta.sentEdits} sent edits, recorded decision inputs hold ${total}`,
    );
  }

  if (taken !== meta.takenEdits) {
    errors.push(
      `meta ${shard.id} reports ${meta.takenEdits} taken edits from coverage, recorded decisions took ${taken}`,
    );
  }

  const totals = { savedEdits, editEntries, savedAnswers, replayedSavedAnswers, probeSteps };

  for (const field of [
    "savedEdits",
    "editEntries",
    "savedAnswers",
    "replayedSavedAnswers",
    "probeSteps",
  ] as const) {
    if (meta[field] !== totals[field]) {
      errors.push(`meta ${shard.id} reports ${field} ${meta[field]}, tape has ${totals[field]}`);
    }
  }

  if ((meta.counts["answer saved"] ?? 0) !== savedAnswers) {
    errors.push(`meta ${shard.id} coverage differs from ${savedAnswers} saved answers`);
  }

  if (steps.length !== meta.tapeSteps) {
    errors.push(`tape ${shard.id} has ${steps.length} steps, not meta's ${meta.tapeSteps}`);
  }

  return { errors, recordedSentEdits: total, recordedTakenEdits: taken, repeatedSubmissions };
}

export async function writeResult(resultsDir: string, host: Host, result: Result): Promise<void> {
  const file = resultPath(resultsDir, host, result.shard);
  const temp = `${file}.${process.pid}.${crypto.randomUUID()}.tmp`;
  await mkdir(dirname(file), { recursive: true });

  try {
    await writeFile(temp, `${JSON.stringify(result)}\n`, { flag: "wx" });
    await link(temp, file);
  } finally {
    await rm(temp, { force: true });
  }
}

export type HostSummary = {
  readonly stories: number;
  readonly sentEdits: number;
  readonly steps: number;
  readonly shards: number;
};

export type GateReport = {
  readonly ok: boolean;
  readonly release: boolean;
  readonly scope: Plan["scope"];
  readonly errors: ReadonlyArray<string>;
  readonly planDigest: string;
  readonly coreDigest: string;
  readonly shards: number;
  readonly stories: number;
  readonly sentEdits: number;
  readonly recordedSentEdits: number;
  readonly takenEdits: number;
  readonly recordedTakenEdits: number;
  readonly repeatedSubmissions: number;
  readonly targetSentEdits: number;
  readonly savedEdits: number;
  readonly editEntries: number;
  readonly savedAnswers: number;
  readonly replayedSavedAnswers: number;
  readonly probeSteps: number;
  readonly tapeSteps: number;
  readonly tapeBytes: number;
  readonly hosts: Partial<Record<Host, HostSummary>>;
};

export type GateOptions = {
  readonly plan: Plan;
  readonly dataDir: string;
  readonly resultsDir: string;
  readonly buildDir: string;
};

export function checkTargets(plan: Plan, sent: number, taken: number): Array<string> {
  const errors: Array<string> = [];

  if (sent < plan.targetSentEdits) {
    errors.push(`the tapes hold ${sent} sent edits, below the target ${plan.targetSentEdits}`);
  }

  if (plan.scope === "release" && taken < releaseSentEdits) {
    errors.push(`release tapes hold ${taken} taken edits, below ${releaseSentEdits}`);
  }

  return errors;
}

export async function gate({
  plan,
  dataDir,
  resultsDir,
  buildDir,
}: GateOptions): Promise<GateReport> {
  const errors: Array<string> = [];
  const planErrors = validatePlan(plan);

  for (const error of planErrors) {
    errors.push(error);
  }

  const planHash = planDigest(plan);
  let build: BuildEvidence;
  let identity: SourceIdentity;

  try {
    ({ build, identity } = await verifyBuild(buildDir, plan.commit));
  } catch (error) {
    return {
      ok: false,
      release: false,
      scope: plan.scope,
      errors: [error instanceof Error ? error.message : String(error)],
      planDigest: planHash,
      coreDigest: "",
      shards: plan.shards.length,
      stories: 0,
      sentEdits: 0,
      recordedSentEdits: 0,
      takenEdits: 0,
      recordedTakenEdits: 0,
      repeatedSubmissions: 0,
      targetSentEdits: plan.targetSentEdits,
      savedEdits: 0,
      editEntries: 0,
      savedAnswers: 0,
      replayedSavedAnswers: 0,
      probeSteps: 0,
      tapeSteps: 0,
      tapeBytes: 0,
      hosts: {},
    };
  }

  const coreDigest = identity.coreDigest;
  const buildHash = buildDigest(build);
  const expected = new Map<string, Meta>();
  let stories = 0;
  let sentEdits = 0;
  let recordedSentEdits = 0;
  let takenEdits = 0;
  let recordedTakenEdits = 0;
  let repeatedSubmissions = 0;
  let savedEdits = 0;
  let editEntries = 0;
  let savedAnswers = 0;
  let replayedSavedAnswers = 0;
  let probeSteps = 0;
  let tapeSteps = 0;
  let tapeBytes = 0;

  for (const shard of plan.shards) {
    let meta: Meta;

    try {
      meta = await readMeta(metaPath(dataDir, shard.id));
    } catch (error) {
      errors.push(
        `shard ${shard.id} has no readable meta: ${error instanceof Error ? error.message : String(error)}`,
      );

      continue;
    }

    expected.set(shard.id, meta);

    if (meta.shard !== shard.id) {
      errors.push(`meta ${shard.id} names shard ${meta.shard}`);
    }

    if (meta.seedStart !== shard.seedStart) {
      errors.push(`meta ${shard.id} starts at ${meta.seedStart}, not ${shard.seedStart}`);
    }

    if (meta.stories !== shard.stories) {
      errors.push(`meta ${shard.id} has ${meta.stories} stories, not ${shard.stories}`);
    }

    if (meta.stepsPerStory !== shard.steps) {
      errors.push(`meta ${shard.id} has ${meta.stepsPerStory} steps, not ${shard.steps}`);
    }

    if (meta.commit !== plan.commit) {
      errors.push(`meta ${shard.id} names commit ${meta.commit}, not ${plan.commit}`);
    }

    if (meta.coreDigest !== coreDigest) {
      errors.push(`meta ${shard.id} was made with core ${meta.coreDigest}, not ${coreDigest}`);
    }

    if (meta.sourceDigest !== identity.sourceDigest) {
      errors.push(
        `meta ${shard.id} was made from source ${meta.sourceDigest}, not ${identity.sourceDigest}`,
      );
    }

    if (meta.modelDigest !== identity.modelDigest) {
      errors.push(
        `meta ${shard.id} was made from model ${meta.modelDigest}, not ${identity.modelDigest}`,
      );
    }

    let tape: Uint8Array;

    try {
      tape = await readTape(tapePath(dataDir, shard.id));
    } catch (error) {
      errors.push(
        `shard ${shard.id} has no readable tape: ${error instanceof Error ? error.message : String(error)}`,
      );

      continue;
    }

    const check = checkTape(tape, meta, shard);

    for (const error of check.errors) {
      errors.push(error);
    }

    recordedSentEdits += check.recordedSentEdits;
    takenEdits += meta.takenEdits;
    recordedTakenEdits += check.recordedTakenEdits;
    repeatedSubmissions += check.repeatedSubmissions;
    stories += meta.stories;
    sentEdits += meta.sentEdits;
    savedEdits += meta.savedEdits;
    editEntries += meta.editEntries;
    savedAnswers += meta.savedAnswers;
    replayedSavedAnswers += meta.replayedSavedAnswers;
    probeSteps += meta.probeSteps;
    tapeSteps += meta.tapeSteps;
    tapeBytes += meta.tapeBytes;
  }

  errors.push(...checkTargets(plan, recordedSentEdits, recordedTakenEdits));

  const summaries: Partial<Record<Host, HostSummary>> = {};
  const planIds = new Set(plan.shards.map(({ id }) => id));

  for (const host of hosts) {
    const folder = join(resultsDir, host);
    let files: Array<string>;

    try {
      files = (await readdir(folder)).filter((name) => name.endsWith(".json")).sort();
    } catch {
      files = [];
    }

    const seenShards = new Map<string, string>();
    let hostStories = 0;
    let hostSent = 0;
    let hostSteps = 0;
    let hostShards = 0;

    for (const file of files) {
      const fileShard = file.slice(0, -".json".length);
      const where = `${host}/${file}`;

      if (!planIds.has(fileShard)) {
        errors.push(`unexpected result file ${where}`);
      }

      let result: Result;

      try {
        result = parseResult(await readFile(join(folder, file), "utf8"));
      } catch (error) {
        errors.push(
          `damaged result ${where}: ${error instanceof Error ? error.message : String(error)}`,
        );

        continue;
      }

      if (result.host !== host) {
        errors.push(`result ${where} names host ${result.host}`);
      }

      if (result.shard !== fileShard) {
        errors.push(`result ${where} names shard ${result.shard}`);
      }

      const prior = seenShards.get(result.shard);

      if (prior !== undefined) {
        errors.push(`duplicate result for ${host}/${result.shard}: ${prior} and ${file}`);
      } else {
        seenShards.set(result.shard, file);
      }

      const meta = expected.get(result.shard);

      if (meta === undefined) {
        if (planIds.has(result.shard)) {
          errors.push(`result ${where} has no recorded meta`);
        }

        continue;
      }

      if (result.planDigest !== planHash) {
        errors.push(`result ${where} is for another plan`);
      }

      if (result.coreDigest !== coreDigest) {
        errors.push(`result ${where} was played with core ${result.coreDigest}, not ${coreDigest}`);
      }

      if (result.tapeDigest !== meta.tapeDigest) {
        errors.push(`result ${where} played tape ${result.tapeDigest}, not ${meta.tapeDigest}`);
      }

      if (result.sourceDigest !== identity.sourceDigest) {
        errors.push(
          `result ${where} came from source ${result.sourceDigest}, not ${identity.sourceDigest}`,
        );
      }

      if (result.modelDigest !== identity.modelDigest) {
        errors.push(
          `result ${where} came from model ${result.modelDigest}, not ${identity.modelDigest}`,
        );
      }

      if (result.buildDigest !== buildHash) {
        errors.push(`result ${where} came from build ${result.buildDigest}, not ${buildHash}`);
      }

      const wantedArtifact = artifactDigestForHost(host, build, coreDigest);

      if (result.artifactDigest !== wantedArtifact) {
        errors.push(
          `result ${where} was played by artifact ${result.artifactDigest}, not ${wantedArtifact}`,
        );
      }

      if (result.stories !== meta.stories) {
        errors.push(`result ${where} saw ${result.stories} stories, not ${meta.stories}`);
      }

      if (result.sentEdits !== meta.sentEdits) {
        errors.push(`result ${where} saw ${result.sentEdits} sent edits, not ${meta.sentEdits}`);
      }

      if (result.steps !== meta.tapeSteps) {
        errors.push(`result ${where} played ${result.steps} steps, not ${meta.tapeSteps}`);
      }

      if (result.wrong !== null) {
        errors.push(
          `wrong result at ${where}: seed ${result.wrong.seed}, core ${result.wrong.core}, step ${result.wrong.step}: ${result.wrong.why}`,
        );
      }

      hostStories += result.stories;
      hostSent += result.sentEdits;
      hostSteps += result.steps;
      hostShards += 1;
    }

    for (const shard of plan.shards) {
      if (!seenShards.has(shard.id)) {
        errors.push(`missing result for ${host}/${shard.id}`);
      }
    }

    summaries[host] = {
      stories: hostStories,
      sentEdits: hostSent,
      steps: hostSteps,
      shards: hostShards,
    };
  }

  const ok = errors.length === 0;

  return {
    ok,
    release: plan.scope === "release" && ok,
    scope: plan.scope,
    errors,
    planDigest: planHash,
    coreDigest,
    shards: plan.shards.length,
    stories,
    sentEdits,
    recordedSentEdits,
    takenEdits,
    recordedTakenEdits,
    repeatedSubmissions,
    targetSentEdits: plan.targetSentEdits,
    savedEdits,
    editEntries,
    savedAnswers,
    replayedSavedAnswers,
    probeSteps,
    tapeSteps,
    tapeBytes,
    hosts: summaries,
  };
}
