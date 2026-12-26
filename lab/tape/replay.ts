import { once } from "node:events";
import { readFile } from "node:fs/promises";
import { createServer } from "node:http";
import { basename, join, resolve } from "node:path";
import { parseArgs } from "node:util";

import { chromium, firefox, webkit } from "playwright";
import { literal, nullable, number, object, parse, safeParse, string } from "valibot";

import { CouldNotRun, runMain } from "../../tools/exit.ts";
import { tools } from "../../tools/toolchain.ts";
import { artifactDigestForHost, buildDigest, verifyBuild } from "./identity.ts";
import { playerTimeoutMs } from "./limits.ts";
import { bounded, nativeLines, nodeReply, PlayedSchema, withWorkerd } from "./process.ts";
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

const NativeLineSchema = object({
  host: literal("native"),
  index: number(),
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

class Difference extends Error {
  override name = Difference.name;
}

function reportDifference(result: Result): void {
  const wrong = result.wrong;

  if (wrong !== null) {
    throw new Difference(
      `${result.host}/${result.shard}: seed ${wrong.seed}, core ${wrong.core}, step ${wrong.step}: ${wrong.why}`,
    );
  }
}

const main = async (): Promise<number> => {
  const { values } = parseArgs({
    options: {
      host: { type: "string", default: "all" },
      plan: { type: "string" },
      data: { type: "string" },
      results: { type: "string" },
      build: { type: "string" },
      slice: { type: "string" },
      "timeout-ms": { type: "string", default: String(playerTimeoutMs) },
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

  const timeout = Number(values["timeout-ms"]);

  if (!Number.isSafeInteger(timeout) || timeout < 1 || timeout > playerTimeoutMs) {
    throw new CouldNotRun(`--timeout-ms must be between 1 and ${playerTimeoutMs}`);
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

  const makeResult = (
    host: Host,
    hostVersion: string,
    shard: ShardData,
    played: Played,
  ): Result => ({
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

    reportDifference(result);

    if (
      result.stories !== shard.meta.stories ||
      result.sentEdits !== shard.meta.sentEdits ||
      result.steps !== shard.meta.tapeSteps
    ) {
      throw new CouldNotRun(`result ${file} is stale: incomplete counts`);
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

  const save = async (
    host: Host,
    hostVersion: string,
    shard: ShardData,
    played: Played,
  ): Promise<void> => {
    const result = makeResult(host, hostVersion, shard, played);

    if (
      !result.wrong &&
      (result.stories !== shard.meta.stories ||
        result.sentEdits !== shard.meta.sentEdits ||
        result.steps !== shard.meta.tapeSteps)
    ) {
      throw new CouldNotRun(`${host}/${shard.shard.id} returned incomplete counts`);
    }

    await writeResult(resultsDir, host, result);
    reportDifference(result);
  };

  const playNode = async (missing: ReadonlyArray<ShardData>): Promise<void> => {
    const module = new WebAssembly.Module(coreBytes);

    for (const shard of missing) {
      const tape = await readTape(shard.tapeFile);
      const played = await nodeReply(module, tape, timeout);
      await save("node", process.version, shard, played);
    }
  };

  const playNative = async (missing: ReadonlyArray<ShardData>): Promise<void> => {
    const batches = nativeArgBatches(missing.map((shard) => shard.tapeFile));

    for (const batch of batches) {
      const final: Array<{ shard: ShardData; played: Played }> = [];

      await nativeLines(join(buildDir, "native"), batch, timeout, async (value, index) => {
        const parsed = parse(NativeLineSchema, JSON.parse(value));
        const shard = shards.get(basename(batch[index] ?? "", ".tape"));

        if (!shard || parsed.index !== index) {
          throw new CouldNotRun(`expected native index ${index}, got ${parsed.index}`);
        }

        const played = { ...parsed, seconds: 0 };

        if (parsed.wrong === null && index === batch.length - 1) {
          final.push({ shard, played });
        } else {
          await save("native", "native", shard, played);
        }
      });

      for (const { shard, played } of final) {
        await save("native", "native", shard, played);
      }
    }
  };

  const playWorkerd = async (missing: ReadonlyArray<ShardData>): Promise<void> => {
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

    await withWorkerd(
      {
        "worker.js": await readFile(join(buildDir, "workerd.js"), "utf8"),
        "core.wasm": coreBytes,
        "config.capnp": config,
      },
      timeout,
      async (port) => {
        for (const shard of missing) {
          const tape = await readTape(shard.tapeFile);

          const response = await fetch(`http://127.0.0.1:${port}/`, {
            signal: AbortSignal.timeout(timeout),
            method: "POST",
            body: tape,
          });

          if (!response.ok) {
            throw new CouldNotRun(`workerd answered ${response.status}: ${await response.text()}`);
          }

          const played = parse(PlayedSchema, await response.json());
          await save("workerd", tools.workerd.version, shard, played);
        }
      },
    );
  };

  const browserTypes = { chromium, firefox, webkit } as const;

  const playBrowser = async (
    name: "chromium" | "firefox" | "webkit",
    missing: ReadonlyArray<ShardData>,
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

    try {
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
          const value: unknown = await bounded(
            page.evaluate(
              async (url: string) => {
                const worker = new Worker("/worker.js");

                try {
                  return await new Promise<unknown>((done, fail) => {
                    worker.onmessage = (event: MessageEvent<unknown>) => done(event.data);
                    worker.onerror = (event: ErrorEvent) => fail(new Error(event.message));
                    worker.onmessageerror = () => fail(new Error("worker message failed"));
                    worker.postMessage(url);
                  });
                } finally {
                  worker.terminate();
                }
              },
              `/tape/${encodeURIComponent(shard.shard.id)}`,
            ),
            timeout,
            `${name}/${shard.shard.id}`,
          );

          const failure = safeParse(object({ failure: string() }), value);

          if (failure.success) {
            throw new CouldNotRun(`${name}/${shard.shard.id}: ${failure.output.failure}`);
          }

          const played = parse(PlayedSchema, value);
          await save(name, version, shard, played);
        }
      } finally {
        await browser.close();
      }
    } finally {
      await new Promise<void>((done) => {
        server.close(() => done());
        server.closeAllConnections();
      });
    }
  };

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
      await playNode(missing);
    } else if (host === "native") {
      await playNative(missing);
    } else if (host === "workerd") {
      await playWorkerd(missing);
    } else {
      await playBrowser(host, missing);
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

  return 0;
};

await runMain(async () => {
  try {
    return await main();
  } catch (error) {
    if (!Error.isError(error) || error.name !== Difference.name) {
      throw error;
    }

    console.error(error.message);

    return 1;
  }
});
