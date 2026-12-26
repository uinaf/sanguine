import { closeSync, openSync, renameSync, unlinkSync, writeFileSync } from "node:fs";
import { createHash } from "node:crypto";
import { mkdir, readFile } from "node:fs/promises";
import { basename, dirname } from "node:path";
import { parseArgs } from "node:util";

import { CouldNotRun, runMain } from "../../tools/exit.ts";
import { openCore as openBuiltCore } from "../../model/src/blood.ts";
import { compare } from "../../model/src/compare.ts";
import type { Watcher } from "../../model/src/compare.ts";
import type { Core, OpenCore } from "../../model/src/core.ts";
import { Coverage } from "../../model/src/coverage.ts";
import { generate } from "../../model/src/generate.ts";
import { checkInvariants } from "../../model/src/invariants.ts";
import { decodeCoreInput } from "../../model/src/messages.ts";
import { sourceIdentity } from "./identity.ts";
import type { SourceIdentity } from "./identity.ts";
import { maxShardTapeBytes } from "./limits.ts";
import {
  checkTape,
  metaPath,
  parseMeta,
  parseSlice,
  planDigest,
  readPlan,
  readTape,
  sliceShards,
  tapePath,
  writeAtomic,
} from "./shards.ts";
import type { Meta, PlanShard } from "./shards.ts";

const usage = `node lab/tape/record.ts --seed <n> --stories <n> --steps <n> --out <tape> --meta <meta> [--commit <sha>]
node lab/tape/record.ts --plan <plan> --data <dir> [--shard <id> | --slice <k/n>]`;

class TapeDifference extends Error {
  override readonly name = "TapeDifference";

  static is(error: Error): error is TapeDifference {
    return error.constructor === TapeDifference;
  }
}

const whole = (text: string, name: string, least = 1): number => {
  const value = Number(text);

  if (!Number.isSafeInteger(value) || value < least) {
    throw new CouldNotRun(`--${name} needs a whole number of at least ${least}`);
  }

  return value;
};

const u32 = (value: number): Uint8Array => {
  const bytes = new Uint8Array(4);
  new DataView(bytes.buffer).setUint32(0, value, true);

  return bytes;
};

type RecordOptions = {
  readonly shard: string;
  readonly seedStart: number;
  readonly stories: number;
  readonly steps: number;
  readonly outTape: string;
  readonly outMeta: string;
  readonly commit: string;
};

type CoreRole = "comparison" | "probe";

type CoreRecord = {
  readonly role: CoreRole;
  readonly records: Array<Uint8Array>;
};

async function recordShard(options: RecordOptions, identity: SourceIdentity): Promise<Meta> {
  const { shard, seedStart, stories, steps, outTape, outMeta, commit } = options;

  if (seedStart < 0 || seedStart > 2 ** 32 - 1 || seedStart + stories - 1 > 2 ** 32 - 1) {
    throw new CouldNotRun("the seed range is outside the 32-bit seed space");
  }

  await mkdir(dirname(outTape), { recursive: true });
  await mkdir(dirname(outMeta), { recursive: true });

  const coreDigest = identity.coreDigest;
  const tempTape = `${outTape}.${process.pid}.${Date.now()}.tmp`;
  const fd = openSync(tempTape, "w");
  const tapeHash = createHash("sha256");
  const counts = new Map<string, number>();
  const start = performance.now();

  let tapeBytes = 0;
  let tapeSteps = 0;
  let sentEdits = 0;
  let takenEdits = 0;
  let savedEdits = 0;
  let editEntries = 0;
  let savedAnswers = 0;
  let probeSteps = 0;
  let inputs = 0;
  let changes = 0;

  try {
    const head = Buffer.from("SGT2");
    tapeHash.update(head);
    writeFileSync(fd, head);
    tapeBytes += head.byteLength;

    for (let seed = seedStart; seed < seedStart + stories; seed += 1) {
      const parts: Array<Uint8Array> = [];
      const cores: Array<CoreRecord> = [];
      const pieces = new Map<string, number>();

      let size = 9;

      const reserve = (length: number): void => {
        size += length;

        if (tapeBytes + size > maxShardTapeBytes) {
          throw new CouldNotRun(
            `shard ${shard} is over the shard limit ${maxShardTapeBytes} bytes; use smaller shards of whole stories`,
          );
        }
      };

      const piece = (bytes: Uint8Array): number => {
        const name = createHash("sha256").update(bytes).digest("base64");
        const known = pieces.get(name);

        if (known !== undefined) {
          return known;
        }

        const at = pieces.size;
        reserve(5 + bytes.length);
        pieces.set(name, at);
        parts.push(Uint8Array.of(4), u32(bytes.length), bytes.slice());

        return at;
      };

      const open = async (role: CoreRole): Promise<Core> => {
        reserve(1);
        const core = await openBuiltCore();
        const records: Array<Uint8Array> = [];
        cores.push({ role, records });

        return {
          step: (input: Uint8Array): Uint8Array => {
            reserve(9);
            const asked = piece(input);
            const output = core.step(input);
            const got = piece(output);
            const record = Buffer.allocUnsafe(9);
            record[0] = 3;
            record.writeUInt32LE(asked, 1);
            record.writeUInt32LE(got, 5);
            records.push(record);

            return output;
          },
        } satisfies Core;
      };

      let mainOpens = 1;
      let storySent = 0;

      const comparisonOpen: OpenCore = async () => {
        if (mainOpens === 0) {
          return open("probe");
        }

        mainOpens -= 1;

        return open("comparison");
      };

      const probeOpen: OpenCore = () => open("probe");

      const coverage = new Coverage();

      const watcher: Watcher = {
        restarted: (op, before) => {
          mainOpens += 1;
          coverage.restarted(op, before);
        },
        stepped: (wholeOp, sent, before, seen, after) => {
          if (sent.kind?.case === "stored" && seen.output.toSend) {
            const { entries } = seen.output.toSend;
            savedEdits += entries.length;
            editEntries += entries.filter((entry) => entry.kind.case === "edit").length;
          }

          if (sent.kind?.case === "decide") {
            storySent += sent.kind.value.proposals.length;
          } else if (sent.kind === null) {
            const input = decodeCoreInput(sent.bytes);

            if (input.ok && input.value.kind.case === "decide") {
              storySent += input.value.kind.value.proposals.length;
            }
          }

          coverage.stepped(wholeOp, sent, before, seen, after);
        },
        readOutOfTurn: (copy, turn, more) => coverage.readOutOfTurn(copy, turn, more),
        asked: (question, held, before, seen) => coverage.asked(question, held, before, seen),
        took: (turn, taken, entries) => coverage.took(turn, taken, entries),
        compared: (op, comparison) => {
          coverage.compared(op, comparison);
        },
        wentOn: (client) => coverage.wentOn(client),
        interrupted: (sent, more) => coverage.interrupted(sent, more),
        paged: (page) => coverage.paged(page),
      };

      coverage.startSequence();
      const ops = generate(seed, steps);

      const wrong =
        (await compare(comparisonOpen, ops, watcher)) ?? (await checkInvariants(probeOpen, ops));

      if (wrong !== null) {
        throw new TapeDifference(
          `seed ${seed} differs from the model or breaks a rule: ${JSON.stringify(wrong)}`,
        );
      }

      sentEdits += storySent;
      takenEdits += coverage.edits;
      savedAnswers += coverage.counts.get("answer saved") ?? 0;
      inputs += coverage.inputs;
      changes += coverage.changes;

      for (const [name, count] of coverage.counts) {
        counts.set(name, (counts.get(name) ?? 0) + count);
      }

      for (const core of cores) {
        tapeSteps += core.records.length;

        if (core.role === "probe") {
          probeSteps += core.records.length;
        }
      }

      const storyBytes = Buffer.concat(
        [
          Uint8Array.of(1),
          u32(seed),
          u32(storySent),
          ...parts,
          ...cores.flatMap((core) => [
            Uint8Array.of(core.role === "comparison" ? 2 : 5),
            ...core.records,
          ]),
        ],
        size,
      );

      tapeHash.update(storyBytes);
      writeFileSync(fd, storyBytes);
      tapeBytes += storyBytes.byteLength;
      pieces.clear();
    }

    closeSync(fd);
  } catch (error) {
    try {
      closeSync(fd);
    } catch {}

    try {
      unlinkSync(tempTape);
    } catch {}

    throw error;
  }

  const tapeDigest = tapeHash.digest("hex");
  renameSync(tempTape, outTape);

  const seconds = (performance.now() - start) / 1000;

  const meta: Meta = {
    schema: "sanguine-tape-meta/3",
    shard,
    seedStart,
    stories,
    stepsPerStory: steps,
    sentEdits,
    takenEdits,
    savedEdits,
    editEntries,
    savedAnswers,
    replayedSavedAnswers: savedAnswers - savedEdits,
    probeSteps,
    tapeSteps,
    tapeBytes,
    tapeDigest,
    coreDigest,
    sourceDigest: identity.sourceDigest,
    modelDigest: identity.modelDigest,
    commit,
    seconds: Number(seconds.toFixed(3)),
    inputs,
    changes,
    counts: Object.fromEntries(
      [...counts.entries()].sort(([left], [right]) => left.localeCompare(right)),
    ),
  };

  await writeAtomic(outMeta, `${JSON.stringify(meta)}\n`);

  return meta;
}

type PlanSummary = {
  readonly shard: string;
  readonly action: "recorded" | "skipped";
  readonly sentEdits: number;
  readonly takenEdits: number;
  readonly savedEdits: number;
  readonly stories: number;
  readonly tapeDigest: string;
  readonly seconds: number;
};

const priorComplete = async (
  outTape: string,
  outMeta: string,
  shard: PlanShard,
  commit: string,
  identity: SourceIdentity,
): Promise<Meta | undefined> => {
  let meta: Meta;

  try {
    meta = parseMeta(await readFile(outMeta, "utf8"));
  } catch (error) {
    if (error instanceof Error && "code" in error && error.code === "ENOENT") {
      return undefined;
    }

    throw new CouldNotRun(
      `meta ${shard.id} is damaged: ${error instanceof Error ? error.message : String(error)}`,
    );
  }

  if (
    meta.shard !== shard.id ||
    meta.seedStart !== shard.seedStart ||
    meta.stories !== shard.stories ||
    meta.stepsPerStory !== shard.steps
  ) {
    throw new CouldNotRun(`meta ${shard.id} does not match the plan`);
  }

  if (
    meta.commit !== commit ||
    meta.coreDigest !== identity.coreDigest ||
    meta.sourceDigest !== identity.sourceDigest ||
    meta.modelDigest !== identity.modelDigest
  ) {
    throw new CouldNotRun(`meta ${shard.id} came from another source, model or core`);
  }

  let tape: Uint8Array;

  try {
    tape = await readTape(outTape);
  } catch (error) {
    if (error instanceof Error && "code" in error && error.code === "ENOENT") {
      return undefined;
    }

    throw error;
  }

  const check = checkTape(tape, meta, shard);

  if (check.errors.length > 0) {
    throw new CouldNotRun(
      `meta or tape ${shard.id} does not match its meta: ${check.errors.join("; ")}`,
    );
  }

  return meta;
};

const main = async (): Promise<number> => {
  const { values } = parseArgs({
    options: {
      plan: { type: "string" },
      data: { type: "string" },
      shard: { type: "string" },
      slice: { type: "string" },
      seed: { type: "string" },
      stories: { type: "string" },
      steps: { type: "string" },
      out: { type: "string" },
      meta: { type: "string" },
      commit: { type: "string", default: "unknown" },
      help: { type: "boolean", default: false },
    },
  });

  if (values.help) {
    console.log(usage);

    return 0;
  }

  try {
    if (values.plan !== undefined) {
      if (values.data === undefined) {
        throw new CouldNotRun(usage);
      }

      if (values.shard !== undefined && values.slice !== undefined) {
        throw new CouldNotRun("choose --shard or --slice, not both");
      }

      const plan = await readPlan(values.plan);
      const planHash = planDigest(plan);
      const dataDir = values.data;

      const selected =
        values.shard === undefined
          ? sliceShards(plan.shards, parseSlice(values.slice))
          : plan.shards.filter(({ id }) => id === values.shard);

      if (values.shard !== undefined && selected.length === 0) {
        throw new CouldNotRun(`the plan has no shard ${values.shard}`);
      }

      const identity = await sourceIdentity();
      const summaries: Array<PlanSummary> = [];

      for (const shard of selected) {
        const outTape = tapePath(dataDir, shard.id);
        const outMeta = metaPath(dataDir, shard.id);

        const prior = await priorComplete(outTape, outMeta, shard, plan.commit, identity);

        if (prior !== undefined) {
          summaries.push({
            shard: shard.id,
            action: "skipped",
            sentEdits: prior.sentEdits,
            takenEdits: prior.takenEdits,
            savedEdits: prior.savedEdits,
            stories: prior.stories,
            tapeDigest: prior.tapeDigest,
            seconds: 0,
          });

          continue;
        }

        const meta = await recordShard(
          {
            shard: shard.id,
            seedStart: shard.seedStart,
            stories: shard.stories,
            steps: shard.steps,
            outTape,
            outMeta,
            commit: plan.commit,
          },
          identity,
        );

        summaries.push({
          shard: shard.id,
          action: "recorded",
          sentEdits: meta.sentEdits,
          takenEdits: meta.takenEdits,
          savedEdits: meta.savedEdits,
          stories: meta.stories,
          tapeDigest: meta.tapeDigest,
          seconds: meta.seconds,
        });
      }

      for (const summary of summaries) {
        console.log(JSON.stringify({ ...summary, planDigest: planHash }));
      }

      return 0;
    }

    if (
      values.seed === undefined ||
      values.stories === undefined ||
      values.steps === undefined ||
      values.out === undefined ||
      values.meta === undefined
    ) {
      throw new CouldNotRun(usage);
    }

    const meta = await recordShard(
      {
        shard: values.shard ?? basename(values.out, ".tape"),
        seedStart: whole(values.seed, "seed", 0),
        stories: whole(values.stories, "stories"),
        steps: whole(values.steps, "steps"),
        outTape: values.out,
        outMeta: values.meta,
        commit: values.commit,
      },
      await sourceIdentity(),
    );

    console.log(
      JSON.stringify({
        shard: meta.shard,
        action: "recorded",
        sentEdits: meta.sentEdits,
        takenEdits: meta.takenEdits,
        savedEdits: meta.savedEdits,
        stories: meta.stories,
        tapeDigest: meta.tapeDigest,
        seconds: meta.seconds,
      }),
    );

    return 0;
  } catch (error) {
    if (Error.isError(error) && TapeDifference.is(error)) {
      console.error(error.message);

      return 1;
    }

    throw error;
  }
};

await runMain(main);
