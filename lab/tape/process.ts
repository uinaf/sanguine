import { spawn, type ChildProcess } from "node:child_process";
import { mkdtemp, rm, writeFile } from "node:fs/promises";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { createInterface } from "node:readline";
import { Worker } from "node:worker_threads";

import { type InferOutput, literal, nullable, number, object, parse } from "valibot";
import { thisCheckout } from "../../tools/checkout.ts";
import { CouldNotRun } from "../../tools/exit.ts";
import { installedTool, tools } from "../../tools/toolchain.ts";
import { WrongSchema } from "./shards.ts";

export const PlayedSchema = object({
  stories: number(),
  sentEdits: number(),
  steps: number(),
  wrong: nullable(WrongSchema),
  seconds: number(),
});

export async function bounded<T>(work: Promise<T>, ms: number, name: string): Promise<T> {
  let timer: NodeJS.Timeout | undefined;

  try {
    return await Promise.race([
      work,
      new Promise<never>((_, reject) => {
        timer = setTimeout(() => reject(new CouldNotRun(`${name} timed out after ${ms} ms`)), ms);
      }),
    ]);
  } finally {
    clearTimeout(timer);
  }
}

export async function nodeReply(
  module: WebAssembly.Module,
  tape: Uint8Array,
  ms: number,
): Promise<InferOutput<typeof PlayedSchema>> {
  const worker = new Worker(new URL("./node-worker.ts", import.meta.url), {
    workerData: { module, tape },
  });

  try {
    const answer = new Promise<unknown>((resolve, reject) => {
      worker.once("error", reject);
      worker.once("exit", (code) =>
        reject(new CouldNotRun(`Node player exited ${code} before replying`)),
      );
      worker.once("message", resolve);
    });

    return parse(PlayedSchema, await bounded(answer, ms, "Node player"));
  } finally {
    await worker.terminate();
  }
}

function watch(child: ChildProcess) {
  let failure: Error | undefined;

  const closed = new Promise<number | null>((resolve) => {
    child.once("error", (error) => {
      failure = error;
    });
    child.once("close", (code) => resolve(code));
  });

  return {
    async status() {
      const code = await closed;

      if (failure) {
        throw failure;
      }

      return code;
    },
    async stop() {
      if (child.pid !== undefined && child.exitCode === null && child.signalCode === null) {
        child.kill("SIGKILL");
      }

      await closed;
    },
  };
}

export async function nativeLines(
  program: string,
  batch: ReadonlyArray<string>,
  ms: number,
  accept: (line: string, index: number) => Promise<void>,
): Promise<void> {
  const child = spawn(program, batch, { stdio: ["ignore", "pipe", "inherit"] });
  const running = watch(child);
  const lines = createInterface({ input: child.stdout });

  try {
    const next = lines[Symbol.asyncIterator]();
    let seen = 0;

    for (;;) {
      const line = await bounded(next.next(), ms, "native player");

      if (line.done) {
        break;
      }

      if (seen >= batch.length) {
        throw new CouldNotRun("unexpected native result");
      }

      await accept(line.value, seen);
      seen += 1;
    }

    const code = await bounded(running.status(), ms, "native exit");

    if (seen !== batch.length || code !== 0) {
      throw new CouldNotRun(
        `native played ${seen} of ${batch.length} tapes and ended with ${String(code)}`,
      );
    }
  } finally {
    lines.close();
    await running.stop();
  }
}

export async function withWorkerd(
  files: Readonly<Record<string, string | Uint8Array>>,
  ms: number,
  run: (port: number) => Promise<void>,
): Promise<void> {
  const folder = await mkdtemp(join(tmpdir(), "sanguine-tape-"));

  try {
    for (const [name, bytes] of Object.entries(files)) {
      await writeFile(join(folder, name), bytes);
    }

    const program = join(installedTool(thisCheckout().root, tools.workerd), "bin/workerd");

    const child = spawn(program, ["serve", "--experimental", "--control-fd=1", "config.capnp"], {
      cwd: folder,
      stdio: ["ignore", "pipe", "inherit"],
    });

    const running = watch(child);
    const lines = createInterface({ input: child.stdout });

    try {
      const line = await bounded(lines[Symbol.asyncIterator]().next(), ms, "workerd start");

      if (line.done) {
        throw new CouldNotRun(
          `workerd stopped before listening: ${String(await bounded(running.status(), ms, "workerd exit"))}`,
        );
      }

      const { port } = parse(
        object({ event: literal("listen"), port: number() }),
        JSON.parse(line.value),
      );

      await run(port);
    } finally {
      lines.close();
      await running.stop();
    }
  } finally {
    await rm(folder, { recursive: true, force: true });
  }
}
