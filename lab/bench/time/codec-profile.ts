import type { Profiler } from "node:inspector";

import { CouldNotRun } from "../../../tools/exit.ts";

type Node = Profiler.ProfileNode;

export type Share = { share: number; samples: number };

const fewest = 1000;

const codecName = /^blood\$schema_schema\./u;
const reads = /\.(?:read_|Reader\.|\w+\.decode)/u;
const writes = /\.(?:write_|Writer\.|\w+\.encode)/u;
const freeing = /^__blood_drop_t_(?:(?:Buf|Vec|Option)_)*(\w+)$/u;
const entries = "__blood_drop_t_Buf_Vec_u8";
const steps = /^sanguine_(?:step|output)$/u;

const added = /(?:\$|_)[0-9a-f]{24,}|\.llvm\.\d+/gu;

/** The name of a function without what the compiler adds to it. */
export const plainName = (name: string): string => name.replaceAll(added, "");

/** Whether a function reads, writes or frees messages. */
export const isCodec = (name: string, messages: ReadonlySet<string>): boolean =>
  codecName.test(name) || name === entries || messages.has(freeing.exec(name)?.[1] ?? "");

const typesIn = (code: string): Array<string> =>
  [...code.matchAll(/^(?:pub |priv )?(?:struct|enum) (\w+)/gmu)].flatMap(([, name]) => name ?? []);

/** The types of the messages. A name that the core has too says nothing about who frees it. */
export function messageTypes(schema: string, core: string): ReadonlySet<string> {
  const others = new Set(typesIn(core));

  return new Set(typesIn(schema).filter((name) => !others.has(name)));
}

/**
 * How much of the time in the core belongs to the messages: all functions of the schema with what
 * they call, and what frees a message. Only calls below the JavaScript function `timed` count.
 */
export function shareOfCodec(
  { nodes, samples = [], timeDeltas = [] }: Profiler.Profile,
  { timed, messages }: { timed: string; messages: ReadonlySet<string> },
): Share {
  const spent = new Map<number, number>();
  const byId = new Map(nodes.map((node) => [node.id, node]));
  const seen = { reads: false, writes: false };
  const total = { core: 0, codec: 0, samples: 0 };

  for (const [index, id] of samples.entries()) {
    spent.set(id, (spent.get(id) ?? 0) + (timeDeltas[index] ?? 0));
  }

  const hits = new Map<number, number>();

  for (const id of samples) {
    hits.set(id, (hits.get(id) ?? 0) + 1);
  }

  const open: Array<{ node: Node; isTimed: boolean; isCore: boolean; inCodec: boolean }> = nodes
    .slice(0, 1)
    .map((node) => ({ node, isTimed: false, isCore: false, inCodec: false }));

  for (let next = open.pop(); next !== undefined; next = open.pop()) {
    const { functionName, url } = next.node.callFrame;
    const name = plainName(functionName);
    const isWasm = url.startsWith("wasm:");
    const isTimed = next.isTimed || name === timed;
    const isCore = next.isCore || (isTimed && isWasm && steps.test(name));
    const inCodec = next.inCodec || (isCore && isWasm && isCodec(name, messages));

    if (isCore) {
      const us = spent.get(next.node.id) ?? 0;

      total.core += us;
      total.codec += inCodec ? us : 0;
      total.samples += hits.get(next.node.id) ?? 0;
      seen.reads ||= inCodec && reads.test(name);
      seen.writes ||= inCodec && writes.test(name);
    }

    for (const id of next.node.children ?? []) {
      const node = byId.get(id);

      if (node !== undefined) {
        open.push({ node, isTimed, isCore, inCodec });
      }
    }
  }

  if (total.samples < fewest) {
    throw new CouldNotRun(`the profile has ${total.samples} samples in the core, not ${fewest}`);
  }

  if (!seen.reads || !seen.writes) {
    throw new CouldNotRun("the profile does not show the functions that read and write messages");
  }

  return { share: total.codec / total.core, samples: total.samples };
}
