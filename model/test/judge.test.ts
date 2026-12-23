import { expect, test } from "vite-plus/test";

import { check, CheckerBroken } from "../src/check.ts";
import { compare } from "../src/compare.ts";
import type { Core, OpenCore } from "../src/core.ts";
import { signatureOf } from "../src/failure.ts";
import { generate } from "../src/generate.ts";
import { decodeCoreOutput, encodeCoreOutput } from "../src/messages.ts";
import type { CoreOutput } from "../src/messages.ts";
import { openModel } from "../src/model.ts";
import { printOps } from "../src/print.ts";
import { Random } from "../src/random.ts";
import type { Op } from "../src/run.ts";
import { shrink } from "../src/shrink.ts";
import { same, valueOf } from "../src/values.ts";
import { openCore } from "./fixture-core.ts";
import { findPlanted, plantedNames } from "./planted.ts";

const stoppedCore: OpenCore = () => ({
  step: () => {
    throw new Error("this core always stops");
  },
});

const withOutput = (
  change: (output: Uint8Array, count: number, input: Uint8Array) => Uint8Array,
): OpenCore => {
  let count = 0;

  return (): Core => {
    const core = openCore();

    return {
      step: (input) => {
        count += 1;

        return change(core.step(input), count, input);
      },
    };
  };
};

const read = (bytes: Uint8Array): CoreOutput => {
  const output = decodeCoreOutput(bytes);

  if (output.ok) {
    return output.value;
  }

  throw new Error(output.refusal.reason);
};

const write = (output: CoreOutput): Uint8Array => {
  const encoded = encodeCoreOutput(output);

  if (encoded.ok) {
    return encoded.bytes;
  }

  throw new Error(encoded.refusal.reason);
};

const decide = (text: string, digest = 1): Op => ({
  tag: "decide",
  proposals: [
    {
      author: { id: "ann" },
      oldestOpenEdit: 1,
      edit: {
        clientId: "A",
        number: digest,
        digest: new Uint8Array(32).with(0, digest),
        changes: [
          {
            kind: {
              case: "create",
              value: {
                objectId: `o${digest}`,
                type: "t",
                fields: [{ name: "x", value: valueOf({ case: "text", value: text }) }],
              },
            },
          },
        ],
      },
    },
  ],
});

const isStrange = (input: Uint8Array): boolean =>
  Buffer.from(input).includes(Buffer.from("\u{10000}", "utf8"));

const confirmsEarly: OpenCore = () => openCore("confirmed_too_early");

const cannotOpen: OpenCore = () => {
  throw new TypeError("this core cannot be opened");
};

test.for(plantedNames)("a core that always stops is not taken for %s", (wrong) => {
  expect(() => findPlanted(stoppedCore, wrong)).toThrow("stopped instead of a wrong answer");
});

test("a correct core gives none of the planted mismatches", { timeout: 60_000 }, () => {
  expect(() => findPlanted(() => openCore(), "one_value")).toThrow("only: none");
});

test("any changed byte in any output is noticed", { timeout: 120_000 }, () => {
  const random = new Random(22);
  let noticed = 0;

  for (let at = 0; at < 600; at += 1) {
    const ops = generate(1 + (at % 40), 25);
    let outputs = 0;

    const counted = withOutput((output, count) => {
      outputs = count;

      return output;
    });

    expect(compare(counted, ops)).toBeNull();
    const target = random.between(1, outputs);
    let isSameMessage = false;

    const changed = withOutput((output, count) => {
      if (count !== target || output.length === 0) {
        return output;
      }

      const place = random.between(0, output.length - 1);
      const bytes = output.with(place, (output[place] ?? 0) ^ (1 << random.between(0, 7)));
      const decoded = decodeCoreOutput(bytes);
      isSameMessage = decoded.ok && same(decoded.value, read(output));

      return bytes;
    });

    const failure = compare(changed, ops);

    if (!isSameMessage) {
      expect(failure, `output ${target} of seed ${1 + (at % 40)}`).not.toBeNull();
      noticed += 1;
    }
  }

  expect(noticed).toBeGreaterThan(500);
});

test("a text is cut between characters, and the failure stays", () => {
  const open = withOutput((bytes, _, input) => {
    const output = read(bytes);

    if (output.kind.case !== "toStore" || !isStrange(input)) {
      return bytes;
    }

    const { expectedHead, entries } = output.kind.value;

    return write({
      kind: { case: "toStore", value: { expectedHead: expectedHead + 1, entries } },
    });
  });

  const ops = [decide("ab\u{10000}\u{10000}cd")];
  const first = compare(open, ops);

  if (!first) {
    throw new Error("the wrong head got through");
  }

  const { failure, trouble, ops: short } = shrink(ops, first, (some) => compare(open, some));
  expect(trouble).toBeNull();
  expect(failure.where).toBe("output.toStore.after");
  expect(printOps(short)).toBe('  1. decide: A1/01 by ann: create card {x = "\u{10000}"}');
});

test("shrinking does not change one failure into another", () => {
  const open = withOutput((bytes) => {
    const output = read(bytes);

    if (output.kind.case === "toStore" && output.kind.value.expectedHead > 2) {
      const { expectedHead, entries } = output.kind.value;

      return write({
        kind: { case: "toStore", value: { expectedHead: expectedHead + 1, entries } },
      });
    }

    if (output.kind.case === "released" && output.kind.value.answers.length > 1) {
      const { answers, toSend } = output.kind.value;
      const wrong = answers.map((answer) => ({ ...answer, editNumber: answer.editNumber + 1 }));

      return write({ kind: { case: "released", value: { answers: wrong, toSend } } });
    }

    return bytes;
  });

  const places = new Set<string>();

  for (let seed = 1; seed <= 30; seed += 1) {
    const { found } = check(open, { seed, sequences: 1, steps: 60, fixed: false });

    if (found) {
      expect(signatureOf(found.failure)).toBe(signatureOf(found.first));
      places.add(found.first.where.replaceAll(/\[\d+\]/g, ""));
    }
  }

  expect([...places]).toContain("output.toStore.after");
  expect([...places]).toContain("output.answers.editNumber");
});

test("the last good sequence stays when the shrinker breaks", () => {
  const ops = [decide("a", 1), { tag: "stored", headOff: 0 } as const, decide("b", 2)];
  const first = compare(confirmsEarly, ops);

  if (!first) {
    throw new Error("the plant got through");
  }

  const shrunk = shrink(ops, first, (some) => compare(confirmsEarly, some), {
    passes: [
      (some, at) => {
        if (at > 2) {
          return null;
        }

        throw new Error(`no pass for ${some.length} steps`);
      },
    ],
  });

  expect(shrunk.trouble?.message).toBe("no pass for 1 steps");
  expect(shrunk.failure).toEqual(first);
  expect(shrunk.ops).toEqual(ops.slice(0, 1));
});

test("an error of the comparison itself names its seed", () => {
  let caught: Error | null = null;

  try {
    check(cannotOpen, { seed: 5, sequences: 1, steps: 60, fixed: false });
  } catch (error) {
    caught = error instanceof Error ? error : null;
  }

  expect(caught && CheckerBroken.is(caught) && caught.source).toEqual({ tag: "seed", seed: 5 });
});

test("a plan without a sequence is refused", () => {
  expect(() => check(openModel, { seed: 1, sequences: 0, steps: 60, fixed: false })).toThrow(
    "at least one sequence",
  );
});
