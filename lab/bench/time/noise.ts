import { type InferOutput, array, number, object, record, string, tuple } from "valibot";

import type { Block, Expected } from "./judge.ts";
import type { Reading, Steps } from "./reading.ts";

const Four = tuple([number(), number(), number(), number()]);

/** Each block of a self-check has four numbers for each reading: old, old, new, new. */
export const Noise = array(
  object({
    machine: string(),
    revision: string(),
    workloads: record(
      string(),
      record(
        string(),
        object({
          timeMs: array(Four),
          cpuMs: array(Four),
          serverPeakKiB: array(Four),
          tabsPeakKiB: array(Four),
          serverKeptKiB: array(Four),
          tabsKeptKiB: array(Four),
        }),
      ),
    ),
  }),
);

export type Noise = InferOutput<typeof Noise>;

type Run = Noise[number];

export type Blocks = ReadonlyMap<string, ReadonlyArray<Block>>;

const digits = 10;
const pair = <Value>(name: string, value: Value): [string, Value] => [name, value];
const short = (value: number): number => Math.round(value * digits) / digits;

export function pack(measured: Blocks, about: Omit<Run, "workloads">): Run {
  const packed = [...measured].map(([workload, blocks]) => {
    const read = (step: string, name: keyof Reading) =>
      blocks.map(({ old, new: now }): [number, number, number, number] => {
        const [first, second, third, fourth] = [...old, ...now].map((steps) =>
          short(steps[step]?.[name] ?? Number.NaN),
        );

        return [first ?? 0, second ?? 0, third ?? 0, fourth ?? 0];
      });

    const steps = Object.keys(blocks[0]?.old[0] ?? {}).map((step) =>
      pair(step, {
        ...{ timeMs: read(step, "timeMs"), cpuMs: read(step, "cpuMs") },
        serverPeakKiB: read(step, "serverPeakKiB"),
        tabsPeakKiB: read(step, "tabsPeakKiB"),
        serverKeptKiB: read(step, "serverKeptKiB"),
        tabsKeptKiB: read(step, "tabsKeptKiB"),
      }),
    );

    return pair(workload, Object.fromEntries(steps));
  });

  return { ...about, workloads: Object.fromEntries(packed) };
}

export function unpack({ workloads }: Run): Map<string, Array<Block>> {
  const all = Object.entries(workloads).map(([workload, steps]): [string, Array<Block>] => {
    const blocks = Object.values(steps)[0]?.timeMs.length ?? 0;

    const round = (block: number, place: 0 | 1 | 2 | 3): Steps =>
      Object.fromEntries(
        Object.entries(steps).map(([step, given]) => {
          const read = (name: keyof Reading) => given[name][block]?.[place] ?? Number.NaN;

          return [
            step,
            {
              ...{ timeMs: read("timeMs"), cpuMs: read("cpuMs") },
              ...{ serverPeakKiB: read("serverPeakKiB"), tabsPeakKiB: read("tabsPeakKiB") },
              ...{ serverKeptKiB: read("serverKeptKiB"), tabsKeptKiB: read("tabsKeptKiB") },
            },
          ];
        }),
      );

    return [
      workload,
      Array.from({ length: blocks }, (_, index) => ({
        old: [round(index, 0), round(index, 1)],
        new: [round(index, 2), round(index, 3)],
      })),
    ];
  });

  return new Map(all);
}

export const expectedOf = (blocks: Blocks, length: number): Expected => ({
  blocks: length,
  steps: new Map(
    [...blocks].map(([name, given]) => [name, new Set(Object.keys(given[0]?.old[0] ?? {}))]),
  ),
});
