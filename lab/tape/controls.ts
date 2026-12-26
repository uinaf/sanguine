import { spawnSync } from "node:child_process";
import { chmod, cp, mkdtemp, readFile, rm, writeFile } from "node:fs/promises";
import { existsSync } from "node:fs";
import { tmpdir } from "node:os";
import { join, resolve } from "node:path";
import { pathToFileURL } from "node:url";
import { parseArgs } from "node:util";

import { type InferOutput, literal, nullable, number, object, parse } from "valibot";

import { CouldNotRun } from "../../tools/exit.ts";
import { sha256 } from "./digest.ts";
import { BuildSchema, verifyBuild } from "./identity.ts";
import { maxShardTapeBytes, releaseSentEdits } from "./limits.ts";
import { play } from "./player.ts";
import {
  checkTargets,
  gate,
  nativeArgBatches,
  parseMeta,
  parsePlan,
  parseResult,
  parseSlice,
  readPlan,
  readTape,
  resultPath,
  sliceShards,
  tapePath,
  validatePlan,
  writeResult,
  WrongSchema,
} from "./shards.ts";
import { inspectTape } from "./tape.ts";

const usage =
  "use: node lab/tape/controls.ts --plan <file> --data <dir> --results <dir> --build <dir>";

const { values } = parseArgs({
  options: {
    plan: { type: "string" },
    data: { type: "string" },
    results: { type: "string" },
    build: { type: "string" },
  },
});

if (
  values.plan === undefined ||
  values.data === undefined ||
  values.results === undefined ||
  values.build === undefined
) {
  throw new CouldNotRun(usage);
}

const planFile = resolve(values.plan);
const dataDir = resolve(values.data);
const resultsDir = resolve(values.results);
const buildDir = resolve(values.build);
const plan = await readPlan(planFile);
const { identity } = await verifyBuild(buildDir, plan.commit);
const module = new WebAssembly.Module(identity.coreBytes);
const native = join(buildDir, "native");
const scratch = await mkdtemp(join(tmpdir(), "sanguine-tape-controls-"));

const NativeLine = object({
  host: literal("native"),
  index: number(),
  stories: number(),
  sentEdits: number(),
  steps: number(),
  wrong: nullable(WrongSchema),
});

type NativeLineRead = InferOutput<typeof NativeLine>;

type Check = { readonly control: string; readonly ok: boolean; readonly detail: string };

const checks: Array<Check> = [];

const expect = (condition: boolean, detail: string): void => {
  if (!condition) {
    throw new Error(detail);
  }
};

const control = async (name: string, body: () => Promise<string>): Promise<void> => {
  try {
    const detail = await body();
    checks.push({ control: name, ok: true, detail });
  } catch (error) {
    checks.push({
      control: name,
      ok: false,
      detail: error instanceof Error ? error.message : String(error),
    });
  }
};

const runNode = (
  script: string,
  args: ReadonlyArray<string>,
): { code: number | null; output: string } => {
  const ended = spawnSync(process.execPath, [join(import.meta.dirname, script), ...args], {
    encoding: "utf8",
    timeout: 60_000,
  });

  if (ended.error !== undefined) {
    throw ended.error;
  }

  return { code: ended.status, output: `${ended.stdout}\n${ended.stderr}` };
};

const messageOf = (output: string): string => {
  const line = output
    .split("\n")
    .map((each) => each.trim())
    .find((each) => each.startsWith("CouldNotRun:") || each.includes("could not run:"));

  return (
    line?.replace(/^(CouldNotRun:\s*|could not run:\s*)/u, "") ??
    output.trim().split("\n").at(0) ??
    "refused"
  );
};

const nativePlay = (file: string): { code: number | null; line: NativeLineRead } => {
  const ended = spawnSync(native, [file], { encoding: "utf8", timeout: 60_000 });

  if (ended.error !== undefined) {
    throw ended.error;
  }

  const line = ended.stdout.trim().split("\n").at(-1) ?? "";
  const parsed: NativeLineRead = parse(NativeLine, JSON.parse(line));

  return { code: ended.status, line: parsed };
};

const firstShard = plan.shards[0];

if (firstShard === undefined) {
  throw new CouldNotRun("the plan has no shard");
}

const tape = await readTape(tapePath(dataDir, firstShard.id));
const info = inspectTape(tape);

if (!info.ok) {
  throw new CouldNotRun(`tape ${firstShard.id} cannot be read: ${info.why}`);
}

const targetStep = info.info.steps.find(({ output }) => output.length > 0);

if (targetStep === undefined) {
  throw new CouldNotRun("the first tape has no output bytes to change");
}

const mutatedFile = join(scratch, `${firstShard.id}-changed.tape`);
const mutated = new Uint8Array(tape);
const changedAt = targetStep.output.offset;

mutated[changedAt] = ((mutated[changedAt] ?? 0) + 1) % 256;

await writeFile(mutatedFile, mutated);

await control("changed-result", async () => {
  const played = await play(module, mutated);
  const wrong = played.wrong;

  if (wrong === null) {
    throw new Error("Node did not see a changed output byte");
  }

  expect(
    wrong.seed === targetStep.seed &&
      wrong.core === targetStep.core &&
      wrong.step === targetStep.step,
    `Node blamed seed ${wrong.seed}, core ${wrong.core}, step ${wrong.step}, not ${targetStep.seed}/${targetStep.core}/${targetStep.step}`,
  );
  expect(wrong.why.startsWith("byte 0 "), `Node gave "${wrong.why}" instead of a byte at index 0`);

  const nativeResult = nativePlay(mutatedFile);
  expect(nativeResult.code === 1, `native exited with ${String(nativeResult.code)}, not 1`);
  const nativeWrong = nativeResult.line.wrong;

  if (nativeWrong === null) {
    throw new Error("native did not see a changed output byte");
  }

  expect(
    nativeWrong.seed === targetStep.seed &&
      nativeWrong.core === targetStep.core &&
      nativeWrong.step === targetStep.step,
    `native blamed seed ${nativeWrong.seed}, core ${nativeWrong.core}, step ${nativeWrong.step}`,
  );

  return `Node and native found seed ${targetStep.seed}, core ${targetStep.core}, step ${targetStep.step}: ${wrong.why}`;
});

const replayFirst = (
  host: string,
  results: string,
  build = buildDir,
  data = dataDir,
  ms = 30_000,
) =>
  runNode("replay.ts", [
    "--host",
    host,
    "--slice",
    `0/${plan.shards.length}`,
    "--plan",
    planFile,
    "--data",
    data,
    "--results",
    results,
    "--build",
    build,
    "--timeout-ms",
    String(ms),
  ]);

await control("quoted-folder", async () => {
  const data = join(scratch, 'run"1');
  await cp(dataDir, data, { recursive: true });
  const replay = replayFirst("native", join(scratch, "quoted-results"), buildDir, data);
  expect(replay.code === 0, replay.output);

  return 'played run"1';
});

await control("launch-error", async () => {
  const build = join(scratch, "no-execute");
  await cp(buildDir, build, { recursive: true });
  await chmod(join(build, "native"), 0o644);
  const results = join(scratch, "launch-results");
  const replay = replayFirst("native", results, build);
  expect(replay.code === 2 && replay.output.includes("EACCES"), replay.output);
  expect(!existsSync(resultPath(results, "native", firstShard.id)), "persisted a launch failure");
  expect(replayFirst("native", results).code === 0, "native did not resume");

  return "EACCES left the tape pending; resumed";
});

for (const [scenario, host, wanted] of [
  ["silent-worker", "chromium", "timed out"],
  ["fetch-failed", "chromium", "tape answered 500"],
  ["stalled-native", "native", "timed out"],
  ["bad-line", "native", "JSON"],
  ["failed-exit", "native", "ended with 2"],
  ["duplicate-line", "native", "unexpected native result"],
  ["workerd-failed", "workerd", "workerd answered 500"],
] as const) {
  await control(scenario, async () => {
    const results = join(scratch, scenario);
    await cp(resultsDir, results, { recursive: true });
    const last = plan.shards.at(-1);

    if (!last || firstShard.id === last.id) {
      throw new Error("use the nine-story pilot to check partial resume");
    }

    const previous = resultPath(results, host, firstShard.id);
    const pending = resultPath(results, host, last.id);
    const before = await readFile(previous, "utf8");
    const answer = parseResult(await readFile(pending, "utf8"));
    await rm(pending);
    const fixture = join(results, "transport.mjs");
    const pid = join(results, "player.pid");
    await writeFile(
      fixture,
      `
import cp from "node:child_process";
import fs from "node:fs/promises";
import {syncBuiltinESMExports} from "node:module";
const scenario = ${JSON.stringify(scenario)};
const read = fs.readFile;
const spawn = cp.spawn;
let reads = 0;
fs.readFile = async (file, options) => {
  if (options === "utf8" && String(file).endsWith("browser-worker.js") && scenario === "silent-worker")
    return "onmessage = () => close()";
  if (options === "utf8" && String(file).endsWith("workerd.js") && scenario === "workerd-failed")
    return "export default {fetch(){return new Response('unavailable',{status:500})}}";
  if (file === ${JSON.stringify(tapePath(dataDir, last.id))} && scenario === "fetch-failed" && ++reads === 2)
    throw new Error("tape unavailable");
  return read(file,options);
};
cp.spawn = (program,args,options) => {
  if (program === ${JSON.stringify(native)}) {
    const line = ${JSON.stringify(JSON.stringify({ ...answer, index: 0 }))};
    const reply = 'console.log(' + JSON.stringify(line) + ');';
    const code = 'require("node:fs").writeFileSync(process.argv[1],String(process.pid));' +
      (scenario === "failed-exit" ? reply + 'process.exitCode=2;' :
      scenario === "duplicate-line" ? reply + reply :
      (scenario === "bad-line" ? 'console.log("invalid JSON");' : '') + 'setInterval(()=>{},60000)');
    return spawn(process.execPath,["-e",code,${JSON.stringify(pid)}],options);
  }
  return spawn(program,args,options);
};
syncBuiltinESMExports();
`,
    );

    const args = [
      join(import.meta.dirname, "replay.ts"),
      "--host",
      host,
      "--plan",
      planFile,
      "--data",
      dataDir,
      "--results",
      results,
      "--build",
      buildDir,
    ];

    const failed = spawnSync(
      process.execPath,
      ["--import", pathToFileURL(fixture).href, ...args, "--timeout-ms", "3000"],
      { encoding: "utf8", timeout: 30_000 },
    );

    expect(
      failed.status === 2 && failed.stderr.includes(wanted),
      `${scenario}: ${failed.stderr} ${String(failed.error)}`,
    );
    expect(!existsSync(pending), `wrote a result after ${scenario}`);

    if (host === "native") {
      const child = Number(await readFile(pid, "utf8"));
      let gone = false;

      try {
        process.kill(child, 0);
      } catch (error) {
        gone = Error.isError(error) && "code" in error && error.code === "ESRCH";
      }

      expect(gone, "native child still present");
    }

    const resumed = runNode("replay.ts", args.slice(1));
    expect(resumed.code === 0 && resumed.output.includes('"recorded":1'), resumed.output);
    expect((await readFile(previous, "utf8")) === before && existsSync(pending), "lost prior work");

    return `${wanted}: exit 2, resumed only ${last.id}`;
  });
}

await control("persistent-difference", async () => {
  const data = join(scratch, "difference-data");
  const results = join(scratch, "difference-results");
  await cp(dataDir, data, { recursive: true });
  await writeFile(tapePath(data, firstShard.id), mutated);
  const file = join(data, "meta", `${firstShard.id}.json`);
  const meta = parseMeta(await readFile(file, "utf8"));
  await writeFile(file, JSON.stringify({ ...meta, tapeDigest: sha256(mutated) }));
  const filename = resultPath(results, "native", firstShard.id);
  const first = replayFirst("native", results, buildDir, data);
  expect(first.code === 1 && first.output.includes("byte 0"), first.output);
  const evidence = await readFile(filename, "utf8");
  const again = replayFirst("native", results, buildDir, data);
  expect(again.code === 1 && again.output.includes("byte 0"), again.output);
  const result = parseResult(evidence);
  let refused = false;

  try {
    await writeResult(results, "native", { ...result, wrong: null });
  } catch (error) {
    refused = Error.isError(error) && "code" in error && error.code === "EEXIST";
  }

  expect(refused && (await readFile(filename, "utf8")) === evidence, "overwrote a mismatch");

  return first.output.trim();
});

await control("saved-counts", async () => {
  const copy = join(scratch, "saved-counts");
  await cp(dataDir, copy, { recursive: true });
  const file = join(copy, "meta", `${firstShard.id}.json`);
  const meta = parseMeta(await readFile(file, "utf8"));

  for (const field of [
    "savedEdits",
    "savedAnswers",
    "replayedSavedAnswers",
    "editEntries",
    "probeSteps",
  ]) {
    await writeFile(file, JSON.stringify({ ...meta, [field]: -1 }));
    const report = await gate({ plan, dataDir: copy, resultsDir, buildDir });
    expect(
      !report.ok && report.errors.some((reason) => reason.includes(`${field} -1`)),
      `accepted ${field} -1`,
    );
  }

  return "recounted commits, edit entries, saved and replayed answers, and probe steps";
});

await control("missing-shard", async () => {
  const copy = join(scratch, "missing-results");

  await cp(resultsDir, copy, { recursive: true });
  const host = "node";
  const target = resultPath(copy, host, firstShard.id);

  await rm(target);
  const report = await gate({ plan, dataDir, resultsDir: copy, buildDir });
  const wanted = `missing result for ${host}/${firstShard.id}`;

  expect(!report.ok, "the gate passed with a missing shard result");
  expect(
    report.errors.some((error) => error.includes(wanted)),
    `the gate did not say "${wanted}"`,
  );

  return report.errors.join("; ");
});

await control("duplicated-shard", async () => {
  const duplicatePlan = { ...plan, shards: [...plan.shards, firstShard] };
  const planErrors = validatePlan(duplicatePlan);

  expect(
    planErrors.some((error) => error.includes(`duplicate shard id ${firstShard.id}`)),
    "the plan check did not name the duplicate shard id",
  );

  let refused = false;

  try {
    parsePlan(JSON.stringify(duplicatePlan));
  } catch (error) {
    refused =
      error instanceof Error && error.message.includes(`duplicate shard id ${firstShard.id}`);
  }

  expect(refused, "parsePlan accepted a duplicated shard");

  const overlappingPlan = {
    ...plan,
    shards: [...plan.shards, { ...firstShard, id: "overlap" }],
  };

  const overlapErrors = validatePlan(overlappingPlan);

  expect(
    overlapErrors.some((error) => error.includes("share seeds")),
    "the plan check did not name the shared seeds",
  );

  const copy = join(scratch, "duplicate-results");

  await cp(resultsDir, copy, { recursive: true });
  const original = resultPath(copy, "node", firstShard.id);
  const extra = resultPath(copy, "node", `${firstShard.id}-copy`);

  await cp(original, extra);
  const report = await gate({ plan, dataDir, resultsDir: copy, buildDir });
  const wanted = `duplicate result for node/${firstShard.id}`;

  expect(!report.ok, "the gate passed with a duplicated shard result");
  expect(
    report.errors.some((error) => error.includes(wanted)),
    `the gate did not say "${wanted}"`,
  );

  return `${planErrors.join("; ")}; ${report.errors.join("; ")}`;
});

await control("truncated-stream", async () => {
  const cuts = [
    ["after the head", 4],
    ["in the first piece", 15],
    ["before the end", tape.length - 1],
  ] as const;

  const notes: Array<string> = [];

  for (const [name, length] of cuts) {
    const truncated = tape.subarray(0, length);
    const file = join(scratch, `cut-${length}.tape`);

    await writeFile(file, truncated);

    const played = await play(module, truncated);
    const cutWrong = played.wrong;

    if (cutWrong === null) {
      throw new Error(`Node accepted the tape cut ${name}`);
    }

    const nativeResult = nativePlay(file);

    expect(
      nativeResult.code === 1,
      `native exited with ${String(nativeResult.code)} on the cut ${name}`,
    );
    expect(nativeResult.line.wrong !== null, `native accepted the tape cut ${name}`);
    notes.push(`${name}: ${cutWrong.why}`);
  }

  const copy = join(scratch, "truncated-results");

  await cp(resultsDir, copy, { recursive: true });
  const file = resultPath(copy, "node", firstShard.id);
  const text = await readFile(file, "utf8");

  await writeFile(file, text.slice(0, Math.floor(text.length / 2)));
  const report = await gate({ plan, dataDir, resultsDir: copy, buildDir });

  expect(!report.ok, "the gate passed with a truncated result stream");
  expect(
    report.errors.some((error) => error.startsWith("damaged result node/")),
    "the gate did not call the result damaged",
  );
  notes.push("truncated result: gate called it damaged");

  return notes.join("; ");
});

await control("stale-native", async () => {
  const stale = join(scratch, "stale-build");

  await cp(buildDir, stale, { recursive: true });
  const bytes = await readFile(join(stale, "native"));
  const changed = new Uint8Array(bytes.length + 1);

  changed.set(bytes);
  changed[bytes.length] = 0;
  await writeFile(join(stale, "native"), changed);

  const report = await gate({ plan, dataDir, resultsDir, buildDir: stale });

  expect(!report.ok, "the gate passed with a stale native binary");
  expect(
    report.errors.some((error) => error.includes("stale native artifact")),
    "the gate did not name the stale native artifact",
  );

  const replay = runNode("replay.ts", [
    "--host",
    "native",
    "--plan",
    planFile,
    "--data",
    dataDir,
    "--results",
    resultsDir,
    "--build",
    stale,
  ]);

  expect(replay.code !== 0, "replay accepted a stale native binary on resume");
  expect(
    replay.output.includes("stale native artifact"),
    "replay did not name the stale native artifact",
  );

  return `gate and replay refused: ${report.errors[0] ?? ""}`;
});

await control("stale-bundles", async () => {
  const stale = join(scratch, "stale-bundles");

  await cp(buildDir, stale, { recursive: true });

  for (const file of ["workerd.js", "browser-worker.js"]) {
    const bytes = await readFile(join(stale, file));
    const changed = new Uint8Array(bytes.length + 1);

    changed.set(bytes);
    changed[bytes.length] = 10;
    await writeFile(join(stale, file), changed);
  }

  const report = await gate({ plan, dataDir, resultsDir, buildDir: stale });

  expect(!report.ok, "the gate passed with stale worker and browser bundles");
  expect(
    report.errors.some((error) => error.includes("stale workerd artifact")),
    "the gate did not name the stale workerd artifact",
  );
  expect(
    report.errors.some((error) => error.includes("stale browserWorker artifact")),
    "the gate did not name the stale browserWorker artifact",
  );

  return report.errors.join("; ");
});

await control("stale-build-core", async () => {
  const stale = join(scratch, "stale-core");

  await cp(buildDir, stale, { recursive: true });

  const file = join(stale, "build.json");
  const evidence = parse(BuildSchema, JSON.parse(await readFile(file, "utf8")));

  await writeFile(file, `${JSON.stringify({ ...evidence, coreDigest: "0".repeat(64) })}\n`);

  const report = await gate({ plan, dataDir, resultsDir, buildDir: stale });

  expect(!report.ok, "the gate passed with a build.json for another core");
  expect(
    report.errors.some((error) => error.includes("stale core.wasm")),
    "the gate did not name the stale core.wasm",
  );

  return report.errors.join("; ");
});

await control("mismatched-source-on-resume", async () => {
  const copy = join(scratch, "mismatch-data");

  await cp(dataDir, copy, { recursive: true });
  const file = join(copy, "meta", `${firstShard.id}.json`);
  const meta = parseMeta(await readFile(file, "utf8"));
  const notes: Array<string> = [];

  for (const field of ["coreDigest", "sourceDigest", "modelDigest"] as const) {
    await writeFile(file, `${JSON.stringify({ ...meta, [field]: "0".repeat(64) })}\n`);

    const resumed = runNode("record.ts", [
      "--plan",
      planFile,
      "--data",
      copy,
      "--shard",
      firstShard.id,
    ]);

    expect(resumed.code !== 0, `record resume accepted a mismatched ${field}`);
    expect(
      resumed.output.includes("came from another source, model or core"),
      `record resume did not name the ${field} mismatch`,
    );
    notes.push(`${field}: ${messageOf(resumed.output)}`);
  }

  return notes.join("; ");
});

await control("wrong-result-on-resume", async () => {
  const copy = join(scratch, "wrong-results");
  await cp(resultsDir, copy, { recursive: true });
  const file = resultPath(copy, "node", firstShard.id);
  const original = parseResult(await readFile(file, "utf8"));

  for (const change of [
    { steps: original.steps + 1 },
    { sentEdits: original.sentEdits + 1 },
    { artifactDigest: "0".repeat(64) },
  ]) {
    await writeFile(file, JSON.stringify({ ...original, ...change }));

    const replay = runNode("replay.ts", [
      "--host",
      "node",
      "--plan",
      planFile,
      "--data",
      dataDir,
      "--results",
      copy,
      "--build",
      buildDir,
    ]);

    expect(
      replay.code === 2 && replay.output.includes("is stale"),
      `resume accepted ${JSON.stringify(change)}`,
    );
  }

  return "refused inconsistent counts and a stale artifact";
});

await control("changed-tape-before-replay", async () => {
  const copy = join(scratch, "changed-data");
  const results = join(scratch, "changed-results");

  await cp(dataDir, copy, { recursive: true });
  await cp(resultsDir, results, { recursive: true });
  await rm(resultPath(results, "node", firstShard.id));
  const file = tapePath(copy, firstShard.id);
  const bytes = new Uint8Array(await readFile(file));

  bytes[5] = ((bytes[5] ?? 0) + 1) % 256;
  await writeFile(file, bytes);

  const replay = runNode("replay.ts", [
    "--host",
    "node",
    "--plan",
    planFile,
    "--data",
    copy,
    "--results",
    results,
    "--build",
    buildDir,
  ]);

  expect(replay.code !== 0, "replay accepted a changed tape");
  expect(
    replay.output.includes(`tape ${firstShard.id} cannot be replayed`),
    "replay did not refuse the changed tape before playing",
  );

  const resultExists = await readFile(resultPath(results, "node", firstShard.id)).then(
    () => true,
    () => false,
  );

  expect(!resultExists, "replay wrote a result for the changed tape");

  return messageOf(replay.output);
});

await control("header-and-meta-inflated", async () => {
  const copy = join(scratch, "inflated-data");

  await cp(dataDir, copy, { recursive: true });
  const tapeFile = tapePath(copy, firstShard.id);
  const bytes = new Uint8Array(await readFile(tapeFile));
  const view = new DataView(bytes.buffer);

  expect(
    bytes[0] === 0x53 && bytes[1] === 0x47 && bytes[2] === 0x54 && bytes[3] === 0x32,
    "the tape is not SGT2",
  );
  expect(bytes[4] === 1, "the first tape record is not a story");

  const oldHeader = view.getUint32(9, true);
  const inflated = oldHeader + 7;

  view.setUint32(9, inflated, true);
  await writeFile(tapeFile, bytes);

  const metaFile = join(copy, "meta", `${firstShard.id}.json`);
  const meta = parseMeta(await readFile(metaFile, "utf8"));

  await writeFile(
    metaFile,
    `${JSON.stringify({
      ...meta,
      sentEdits: meta.sentEdits + 7,
      tapeDigest: sha256(bytes),
    })}\n`,
  );

  const report = await gate({ plan, dataDir: copy, resultsDir, buildDir });
  const wanted = `story 0 header says ${inflated} sent edits, recorded decision inputs hold ${oldHeader}`;

  expect(!report.ok, "the gate passed with an inflated tape header and meta");
  expect(
    report.errors.some((error) => error.includes(wanted)),
    `the gate did not say "${wanted}"`,
  );

  return report.errors.find((error) => error.includes(wanted)) ?? "";
});

await control("zero-step-story", async () => {
  const copy = join(scratch, "zero-data");

  await cp(dataDir, copy, { recursive: true });
  const tapeFile = tapePath(copy, firstShard.id);
  const stories: Array<Uint8Array> = [Buffer.from("SGT2")];

  for (let at = 0; at < firstShard.stories; at += 1) {
    const story = new Uint8Array(9);
    const view = new DataView(story.buffer);

    story[0] = 1;
    view.setUint32(1, firstShard.seedStart + at, true);
    view.setUint32(5, 0, true);
    stories.push(story);
  }

  const tape = Buffer.concat(stories);

  await writeFile(tapeFile, tape);

  const metaFile = join(copy, "meta", `${firstShard.id}.json`);
  const meta = parseMeta(await readFile(metaFile, "utf8"));

  await writeFile(
    metaFile,
    `${JSON.stringify({
      ...meta,
      sentEdits: 0,
      savedEdits: 0,
      tapeSteps: 0,
      tapeBytes: tape.byteLength,
      tapeDigest: sha256(tape),
    })}\n`,
  );

  const report = await gate({ plan, dataDir: copy, resultsDir, buildDir });

  expect(!report.ok, "the gate passed a zero-step story");
  expect(
    report.errors.some((error) => error.includes("has no steps")),
    "the gate did not name the zero-step story",
  );

  return report.errors.filter((error) => error.includes("has no steps")).join("; ");
});

await control("oversized-shard", async () => {
  const copy = join(scratch, "oversized-data");

  await cp(dataDir, copy, { recursive: true });
  const file = join(copy, "meta", `${firstShard.id}.json`);
  const meta = parseMeta(await readFile(file, "utf8"));

  await writeFile(file, `${JSON.stringify({ ...meta, tapeBytes: maxShardTapeBytes + 1 })}\n`);
  const report = await gate({ plan, dataDir: copy, resultsDir, buildDir });

  expect(!report.ok, "the gate passed a shard over the byte limit");
  expect(
    report.errors.some((error) => error.includes("over the shard limit")),
    "the gate did not name the shard byte limit",
  );

  return report.errors.find((error) => error.includes("over the shard limit")) ?? "";
});

await control("release-gate-threshold", async () => {
  const pilotReport = await gate({ plan, dataDir, resultsDir, buildDir });

  expect(
    pilotReport.ok && pilotReport.scope === "pilot" && !pilotReport.release,
    "the pilot gate did not report a passing pilot",
  );

  const lowRelease = { ...plan, scope: "release" as const, targetSentEdits: releaseSentEdits - 1 };
  const lowErrors = validatePlan(lowRelease);

  expect(
    lowErrors.some((error) => error.includes("release plan needs target sent edits")),
    "the plan check did not reject a release target below 100M",
  );

  const releasePlan = { ...plan, scope: "release" as const, targetSentEdits: releaseSentEdits };
  const short = checkTargets(releasePlan, 100_000_000, 99_999_999);
  expect(
    short.length === 1 && short[0]?.includes("99999999 taken edits") === true,
    "meeting the submission target hid an untaken proposal",
  );
  const report = await gate({ plan: releasePlan, dataDir, resultsDir, buildDir });
  const wanted = `below ${releaseSentEdits}`;

  expect(!report.ok, "the release gate passed with pilot-sized tapes");
  expect(!report.release, "the failed release gate reported release success");
  expect(
    report.errors.some((error) => error.includes(wanted)),
    `the release gate did not say "${wanted}"`,
  );

  return `${short.join("; ")}; ${report.errors.find((error) => error.includes(wanted)) ?? ""}`;
});

await control("meta-count-mismatch", async () => {
  const copy = join(scratch, "count-data");

  await cp(dataDir, copy, { recursive: true });
  const file = join(copy, "meta", `${firstShard.id}.json`);
  const meta = parseMeta(await readFile(file, "utf8"));

  await writeFile(file, `${JSON.stringify({ ...meta, sentEdits: meta.sentEdits + 1 })}\n`);

  const report = await gate({ plan, dataDir: copy, resultsDir, buildDir });

  expect(!report.ok, "the gate passed with inconsistent meta counts");
  expect(
    report.errors.some((error) => error.includes("sent edits")),
    "the gate did not name the sent-edit count mismatch",
  );

  const results = join(scratch, "count-results");

  await cp(resultsDir, results, { recursive: true });
  await rm(resultPath(results, "node", firstShard.id));

  const replay = runNode("replay.ts", [
    "--host",
    "node",
    "--plan",
    planFile,
    "--data",
    copy,
    "--results",
    results,
    "--build",
    buildDir,
  ]);

  expect(replay.code !== 0, "replay accepted meta counts that differ from the tape");
  expect(replay.output.includes("sent edits"), "replay did not name the sent-edit count mismatch");

  const resultExists = await readFile(resultPath(results, "node", firstShard.id)).then(
    () => true,
    () => false,
  );

  expect(!resultExists, "replay wrote a result for inconsistent meta counts");

  const resumed = runNode("record.ts", [
    "--plan",
    planFile,
    "--data",
    copy,
    "--shard",
    firstShard.id,
  ]);

  expect(resumed.code !== 0, "record resume skipped meta counts that differ from the tape");
  expect(
    resumed.output.includes("sent edits"),
    "record resume did not name the sent-edit mismatch",
  );

  return report.errors.filter((error) => error.includes("sent edits")).join("; ");
});

await control("corrupted-seed-range", async () => {
  const past = {
    ...plan,
    shards: [{ ...firstShard, seedStart: 2 ** 32 - 1, stories: 2 }, ...plan.shards.slice(1)],
  };

  const pastErrors = validatePlan(past);

  expect(
    pastErrors.some((error) => error.includes("runs past the last seed")),
    "the plan check did not name the seed range past the last seed",
  );

  const negative = {
    ...plan,
    shards: [{ ...firstShard, seedStart: -1, stories: 1 }, ...plan.shards.slice(1)],
  };

  const negativeErrors = validatePlan(negative);

  expect(
    negativeErrors.some((error) => error.includes("bad start seed")),
    "the plan check did not name the negative start seed",
  );

  let refused = false;

  try {
    parsePlan(JSON.stringify(past));
  } catch (error) {
    refused = error instanceof Error && error.message.includes("runs past the last seed");
  }

  expect(refused, "parsePlan accepted a seed range past the last seed");

  const copy = join(scratch, "seed-data");

  await cp(dataDir, copy, { recursive: true });
  const file = join(copy, "meta", `${firstShard.id}.json`);
  const meta = parseMeta(await readFile(file, "utf8"));

  await writeFile(file, `${JSON.stringify({ ...meta, seedStart: meta.seedStart + 1 })}\n`);
  const report = await gate({ plan, dataDir: copy, resultsDir, buildDir });

  expect(!report.ok, "the gate passed with a meta seed range outside the plan");
  expect(
    report.errors.some((error) => error.includes("starts at")),
    "the gate did not name the meta seed range mismatch",
  );

  return `${pastErrors.join("; ")}; ${report.errors.find((error) => error.includes("starts at")) ?? ""}`;
});

await control("bounded-native-argv", async () => {
  const files = Array.from(
    { length: 150 },
    (_, index) => `/tmp/tape-shards/${String(index).padStart(4, "0")}-${"x".repeat(80)}.tape`,
  );

  const batches = nativeArgBatches(files);
  const flat = batches.flat();

  expect(batches.length > 1, "one batch held 150 long tape paths");
  expect(
    batches.every((batch) => batch.length > 0 && batch.length <= 32),
    "a batch held more than 32 paths",
  );
  expect(
    batches.every((batch) => batch.reduce((sum, file) => sum + file.length + 1, 0) <= 16_384),
    "a batch went over 16 KiB of arguments",
  );
  expect(
    flat.length === files.length && flat.every((file, index) => file === files[index]),
    "the batches changed the order or dropped a path",
  );

  const largest = Math.max(...batches.map((batch) => batch.length));

  return `150 paths became ${batches.length} batches, largest ${largest} files`;
});

await control("slice-partition", async () => {
  const notes: Array<string> = [];

  for (let count = 2; count <= 5; count += 1) {
    const seen = new Map<string, number>();

    for (let index = 0; index < count; index += 1) {
      const slice = parseSlice(`${index}/${count}`);
      const part = sliceShards(plan.shards, slice);

      for (const shard of part) {
        seen.set(shard.id, (seen.get(shard.id) ?? 0) + 1);
      }
    }

    expect(
      plan.shards.every((shard) => seen.get(shard.id) === 1),
      `slices of ${count} did not cover every shard once`,
    );
    notes.push(`${count}: ${plan.shards.length} shards once`);
  }

  for (const bad of ["3/2", "a/b", "-1/2", "1/0", "1"]) {
    let refused = false;

    try {
      parseSlice(bad);
    } catch {
      refused = true;
    }

    expect(refused, `parseSlice accepted "${bad}"`);
  }

  return notes.join("; ");
});

await rm(scratch, { recursive: true, force: true });

for (const check of checks) {
  console.log(JSON.stringify(check));
}

const failed = checks.filter(({ ok }) => !ok);

if (failed.length > 0) {
  for (const check of failed) {
    console.error(`${check.control}: ${check.detail}`);
  }
}

process.exitCode = failed.length === 0 ? 0 : 1;
