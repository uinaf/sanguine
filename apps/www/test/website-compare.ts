import { strict as assert } from "node:assert";
import { CouldNotRun } from "../../../tools/exit.ts";
import baseline from "./website-baseline.json" with { type: "json" };

export function slowStartup(before: number, after: number) {
  return after > before + 500;
}

type Sample = {
  engine: string;
  width: number;
  version: string;
  firstFrameMs: number;
  readyMs: number;
  transferBytes: number;
  intervalsMs: Array<number>;
};

export function compareStartup(samples: Array<Sample>) {
  const failures: Array<string> = [];
  assert.equal(samples.length, 6);

  for (const sample of samples) {
    const { engine, width, version } = sample;
    const key = `${engine} ${width}px`;
    const before = baseline.samples.find((row) => row.engine === engine && row.width === width);

    if (!before) {
      throw new CouldNotRun(`Missing baseline: ${key}`);
    }

    if (version !== before.version) {
      throw new CouldNotRun(
        `Browser changed: ${key} is ${version}, baseline uses ${before.version}`,
      );
    }

    for (const metric of ["firstFrameMs", "readyMs"] as const) {
      if (slowStartup(before[metric], sample[metric])) {
        failures.push(
          `${key} ${metric}: ${sample[metric]} ms exceeds baseline ${before[metric]} ms + 500 ms`,
        );
      }
    }

    process.stdout.write(
      `${key} change from ${baseline.revision}: ${JSON.stringify({
        firstFrameMs: sample.firstFrameMs - before.firstFrameMs,
        readyMs: sample.readyMs - before.readyMs,
        transferBytes: sample.transferBytes - before.transferBytes,
        longestIntervalMs:
          Math.round((Math.max(...sample.intervalsMs) - Math.max(...before.intervalsMs)) * 10) / 10,
      })}\n`,
    );
  }

  assert.equal(failures.length, 0, failures.join("\n"));
}
