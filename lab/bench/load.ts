import { readFileSync, writeFileSync } from "node:fs";
import { setFlagsFromString } from "node:v8";
import { runInNewContext } from "node:vm";

import { function_ as callable, parse } from "valibot";

import type { Load } from "./orders.ts";

const forgetPeak = "5";
const isLinux = process.platform === "linux";

setFlagsFromString("--expose-gc");

const collect = parse(callable(), runInNewContext("gc"));

/** Gives garbage back, and starts a new peak where the system can do that. */
export function settleMemory(): void {
  collect();
  collect();

  if (isLinux) {
    writeFileSync("/proc/self/clear_refs", forgetPeak);
  }
}

function peakKiB(): number {
  return isLinux
    ? Number(/^VmHWM:\s+(\d+) kB$/mu.exec(readFileSync("/proc/self/status", "utf8"))?.[1])
    : process.resourceUsage().maxRSS;
}

/** What this process used so far. `coresKiB` is the memory of its cores, which V8 does not count. */
export function readLoad(coresKiB: number): Load {
  const { user, system } = process.cpuUsage();
  const { heapUsed, external } = process.memoryUsage();

  return {
    cpuMs: (user + system) / 1000,
    keptKiB: (heapUsed + external) / 1024 + coresKiB,
    peakKiB: peakKiB(),
  };
}
