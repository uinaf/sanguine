import { spawn } from "node:child_process";
import { once } from "node:events";
import { readFile } from "node:fs/promises";
import { createServer } from "node:http";
import { basename, join, resolve } from "node:path";
import { createInterface } from "node:readline";
import { parseArgs } from "node:util";

import { chromium, firefox, webkit } from "playwright";
import { literal, nullable, number, object, parse, safeParse, string } from "valibot";

import { CouldNotRun } from "../../tools/exit.ts";
import { startWorkerd } from "../../tools/workerd.ts";
import { tools } from "../../tools/toolchain.ts";
import { artifactDigestForHost, buildDigest, verifyBuild } from "./identity.ts";
import { play } from "./player.ts";
import {
  checkTape,
  hosts,
  isHost,
  nativeArgBatches,
  parseMeta,
  parseResult,
  parseSlice,
  planDigest,
  readPlan,
  readTape,
  resultPath,
  sliceShards,
  tapePath,
  writeResult,
  WrongSchema,
} from "./shards.ts";
import type { Host, Meta, Plan, PlanShard, Result } from "./shards.ts";

const usage =
  "use: node lab/tape/replay.ts --host <all|host,...> --plan <file> --data <dir> --results <dir> --build <dir> [--slice <k/n>]";

const PlayedSchema = object({
  stories: number(),
  sentEdits: number(),
  steps: number(),
  wrong: nullable(WrongSchema),
  seconds: number(),
});

const NativeLineSchema = object({
  host: literal("native"),
  file: string(),
  stories: number(),
  sentEdits: number(),
  steps: number(),
  wrong: nullable(WrongSchema),
});

type Played = {
  readonly stories: number;
  readonly sentEdits: number;
  readonly steps: number;
  readonly wrong: Result["wrong"];
  readonly seconds: number;
};

type ShardData = {
  readonly shard: PlanShard;
  readonly meta: Meta;
  readonly tapeFile: string;
};

const { values } = parseArgs({
  options: {
    host: { type: "string", default: "all" },
    plan: { type: "string" },
    data: { type: "string" },
    results: { type: "string" },
    build: { type: "string" },
    slice: { type: "string" },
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

const wantedHosts: ReadonlyArray<Host> =
  values.host === "all"
    ? hosts
    : values.host.split(",").map((name) => {
        if (!isHost(name)) {
          throw new CouldNotRun(`unknown host "${name}"; use ${hosts.join(", ")}`);
        }

        return name;
      });

const plan: Plan = await readPlan(values.plan);
const planHash = planDigest(plan);
const slice = parseSlice(values.slice);
const selectedShards = sliceShards(plan.shards, slice);
const sliceText = values.slice ?? "0/1";
const dataDir = resolve(values.data);
const resultsDir = resolve(values.results);
const buildDir = resolve(values.build);
const { build, identity } = await verifyBuild(buildDir, plan.commit);
const coreBytes = identity.coreBytes;
const coreDigest = identity.coreDigest;
const buildHash = buildDigest(build);

const shards = new Map<string, ShardData>();

for (const shard of selectedShards) {
  const meta = parseMeta(await readFile(join(dataDir, "meta", `${shard.id}.json`), "utf8"));

  if (
    meta.shard !== shard.id ||
    meta.seedStart !== shard.seedStart ||
    meta.stories !== shard.stories ||
    meta.stepsPerStory !== shard.steps ||
    meta.commit !== plan.commit
  ) {
    throw new CouldNotRun(`meta of ${shard.id} does not match the plan`);
  }

  if (
    meta.coreDigest !== coreDigest ||
    meta.sourceDigest !== identity.sourceDigest ||
    meta.modelDigest !== identity.modelDigest
  ) {
    throw new CouldNotRun(`meta of ${shard.id} came from another source, model or core`);
  }

  shards.set(shard.id, { shard, meta, tapeFile: tapePath(dataDir, shard.id) });
}

const makeResult = (host: Host, hostVersion: string, shard: ShardData, played: Played): Result => ({
  schema: "sanguine-tape-result/2",
  host,
  hostVersion,
  shard: shard.shard.id,
  planDigest: planHash,
  coreDigest,
  tapeDigest: shard.meta.tapeDigest,
  sourceDigest: identity.sourceDigest,
  modelDigest: identity.modelDigest,
  buildDigest: buildHash,
  artifactDigest: artifactDigestForHost(host, build, coreDigest),
  stories: played.stories,
  sentEdits: played.sentEdits,
  steps: played.steps,
  wrong: played.wrong,
  seconds: Number(played.seconds.toFixed(3)),
});

const completed = async (host: Host, shard: ShardData): Promise<boolean> => {
  const file = resultPath(resultsDir, host, shard.shard.id);
  let text: string;

  try {
    text = await readFile(file, "utf8");
  } catch (error) {
    if (error instanceof Error && "code" in error && error.code === "ENOENT") {
      return false;
    }

    throw error;
  }

  let result: Result;

  try {
    result = parseResult(text);
  } catch (error) {
    throw new CouldNotRun(
      `result ${file} is damaged: ${error instanceof Error ? error.message : String(error)}`,
    );
  }

  if (
    result.host !== host ||
    result.wrong !== null ||
    result.stories !== shard.meta.stories ||
    result.sentEdits !== shard.meta.sentEdits ||
    result.steps !== shard.meta.tapeSteps ||
    result.shard !== shard.shard.id ||
    result.planDigest !== planHash ||
    result.coreDigest !== coreDigest ||
    result.tapeDigest !== shard.meta.tapeDigest ||
    result.sourceDigest !== identity.sourceDigest ||
    result.modelDigest !== identity.modelDigest ||
    result.buildDigest !== buildHash ||
    result.artifactDigest !== artifactDigestForHost(host, build, coreDigest)
  ) {
    throw new CouldNotRun(`result ${file} is stale or comes from another source, model or build`);
  }

  return true;
};

const preflight = async (): Promise<void> => {
  for (const shard of shards.values()) {
    const tape = await readTape(shard.tapeFile);
    const { errors } = checkTape(tape, shard.meta, shard.shard);

    if (errors.length > 0) {
      throw new CouldNotRun(`tape ${shard.shard.id} cannot be replayed: ${errors.join("; ")}`);
    }
  }
};

const writeAndTrack = async (
  host: Host,
  hostVersion: string,
  shard: ShardData,
  played: Played,
  wrongs: Array<string>,
): Promise<void> => {
  const result = makeResult(host, hostVersion, shard, played);
  await writeResult(resultsDir, host, result);

  if (result.wrong !== null) {
    wrongs.push(
      `${host}/${shard.shard.id}: seed ${result.wrong.seed}, core ${result.wrong.core}, step ${result.wrong.step}: ${result.wrong.why}`,
    );
  }
};

const playNode = async (
  missing: ReadonlyArray<ShardData>,
  wrongs: Array<string>,
): Promise<void> => {
  const module = new WebAssembly.Module(coreBytes);

  for (const shard of missing) {
    const tape = await readTape(shard.tapeFile);
    const start = performance.now();
    const played = await play(module, tape);
    const seconds = (performance.now() - start) / 1000;
    await writeAndTrack("node", process.version, shard, { ...played, seconds }, wrongs);
  }
};

const playNativeBatch = async (
  batch: ReadonlyArray<string>,
  byFile: ReadonlyMap<string, ShardData>,
  wrongs: Array<string>,
): Promise<void> => {
  const native = join(buildDir, "native");

  const child = spawn(native, [...batch], {
    stdio: ["ignore", "pipe", "inherit"],
  });

  const ended = new Promise<number | null>((done) => {
    child.on("close", (code) => done(code));
  });

  let problem: unknown;
  const input = createInterface({ input: child.stdout });
  let seen = 0;

  for await (const line of input) {
    if (line.trim() === "") {
      continue;
    }

    try {
      const parsed = parse(NativeLineSchema, JSON.parse(line));
      const shard = byFile.get(basename(parsed.file));

      if (shard === undefined) {
        throw new Error(`native answered for an unknown tape ${parsed.file}`);
      }

      seen += 1;
      await writeAndTrack(
        "native",
        "native",
        shard,
        {
          stories: parsed.stories,
          sentEdits: parsed.sentEdits,
          steps: parsed.steps,
          wrong: parsed.wrong,
          seconds: 0,
        },
        wrongs,
      );
    } catch (error) {
      problem = error;
      break;
    }
  }

  const code = await ended;

  if (problem !== undefined) {
    throw new CouldNotRun(
      `native output could not be read: ${Error.isError(problem) ? problem.message : String(problem)}`,
    );
  }

  if (seen !== batch.length || (code !== 0 && code !== 1)) {
    throw new CouldNotRun(
      `native played ${seen} of ${batch.length} tapes and ended with ${String(code)}`,
    );
  }
};

const playNative = async (
  missing: ReadonlyArray<ShardData>,
  wrongs: Array<string>,
): Promise<void> => {
  const byFile = new Map(missing.map((shard) => [`${shard.shard.id}.tape`, shard]));
  const batches = nativeArgBatches(missing.map((shard) => shard.tapeFile));

  for (const batch of batches) {
    await playNativeBatch(batch, byFile, wrongs);
  }
};

const playWorkerd = async (
  missing: ReadonlyArray<ShardData>,
  wrongs: Array<string>,
): Promise<void> => {
  const config = `using Workerd = import "/workerd/workerd.capnp";
const config :Workerd.Config = (
  services = [(name = "main", worker = .main)],
  sockets = [(name = "http", address = "127.0.0.1:0", http = (), service = "main")],
);
const main :Workerd.Worker = (
  modules = [
    (name = "worker.js", esModule = embed "worker.js"),
    (name = "core.wasm", wasm = embed "core.wasm"),
  ],
  compatibilityDate = "2026-12-01",
);
`;

  const server = await startWorkerd({
    "worker.js": await readFile(join(buildDir, "workerd.js"), "utf8"),
    "core.wasm": coreBytes,
    "config.capnp": config,
  });

  try {
    for (const shard of missing) {
      const tape = await readTape(shard.tapeFile);

      const response = await fetch(`http://127.0.0.1:${server.port()}/`, {
        method: "POST",
        body: tape,
      });

      if (!response.ok) {
        throw new CouldNotRun(`workerd answered ${response.status}: ${await response.text()}`);
      }

      const played = parse(PlayedSchema, await response.json());
      await writeAndTrack("workerd", tools.workerd.version, shard, played, wrongs);
    }
  } finally {
    await server.stop();
  }
};

const browserTypes = { chromium, firefox, webkit } as const;

const playBrowser = async (
  name: "chromium" | "firefox" | "webkit",
  missing: ReadonlyArray<ShardData>,
  wrongs: Array<string>,
): Promise<void> => {
  const workerCode = await readFile(join(buildDir, "browser-worker.js"), "utf8");

  const server = createServer((request, response) => {
    const url = request.url ?? "/";
    const tape = /^\/tape\/([^/]+)$/u.exec(url);

    if (tape !== null) {
      const shard = shards.get(decodeURIComponent(tape[1] ?? ""));

      if (shard === undefined) {
        response.writeHead(404).end();

        return;
      }

      readTape(shard.tapeFile).then(
        (bytes) => {
          response.setHeader("content-type", "application/octet-stream");
          response.end(bytes);
        },
        () => response.writeHead(500).end(),
      );

      return;
    }

    if (url === "/core.wasm") {
      response.setHeader("content-type", "application/wasm");
      response.end(coreBytes);

      return;
    }

    if (url === "/worker.js") {
      response.setHeader("content-type", "text/javascript");

      return response.end(workerCode);
    }

    response.setHeader("content-type", "text/html");

    return response.end("<!doctype html>");
  });

  server.listen(0, "127.0.0.1");
  await once(server, "listening");
  const address = safeParse(object({ port: number() }), server.address());

  if (!address.success) {
    throw new CouldNotRun("the tape server has no port");
  }

  const browser = await browserTypes[name].launch();

  try {
    const version = browser.version();
    const page = await browser.newPage();

    await page.goto(`http://127.0.0.1:${address.output.port}/`);

    for (const shard of missing) {
      const value: unknown = await page.evaluate(
        async (url: string) => {
          return await new Promise<unknown>((done) => {
            const worker = new Worker("/worker.js");

            worker.onmessage = (event: MessageEvent<unknown>) => {
              worker.terminate();
              done(event.data);
            };

            worker.onerror = (event: ErrorEvent) => {
              worker.terminate();
              done({
                stories: 0,
                sentEdits: 0,
                steps: 0,
                seconds: 0,
                wrong: { seed: 0, core: 0, step: 0, why: event.message },
              });
            };

            worker.postMessage(url);
          });
        },
        `/tape/${encodeURIComponent(shard.shard.id)}`,
      );

      const played = parse(PlayedSchema, value);
      await writeAndTrack(name, version, shard, played, wrongs);
    }
  } finally {
    await browser.close();
    await new Promise<void>((done) => {
      server.close(() => done());
    });
  }
};

const wrongs: Array<string> = [];

await preflight();

for (const host of wantedHosts) {
  const missing: Array<ShardData> = [];

  for (const shard of selectedShards) {
    const data = shards.get(shard.id);

    if (data === undefined) {
      throw new CouldNotRun(`the plan shard ${shard.id} has no data`);
    }

    if (!(await completed(host, data))) {
      missing.push(data);
    }
  }

  if (missing.length === 0) {
    console.log(
      JSON.stringify({ host, slice: sliceText, recorded: 0, skipped: selectedShards.length }),
    );

    continue;
  }

  if (host === "node") {
    await playNode(missing, wrongs);
  } else if (host === "native") {
    await playNative(missing, wrongs);
  } else if (host === "workerd") {
    await playWorkerd(missing, wrongs);
  } else {
    await playBrowser(host, missing, wrongs);
  }

  console.log(
    JSON.stringify({
      host,
      slice: sliceText,
      recorded: missing.length,
      skipped: selectedShards.length - missing.length,
    }),
  );
}

for (const wrong of wrongs) {
  console.error(wrong);
}

process.exitCode = wrongs.length === 0 ? 0 : 1;
