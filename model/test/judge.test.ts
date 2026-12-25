import { expect, test } from "vite-plus/test";

import { check, CheckerBroken } from "../src/check.ts";
import { compare } from "../src/compare.ts";
import type { Core, OpenCore } from "../src/core.ts";
import { exactSignatureOf } from "../src/failure.ts";
import { generate } from "../src/generate.ts";
import { decodeCoreOutput, decodeEntry, encodeCoreOutput, encodeEntry } from "../src/messages.ts";
import type { CoreOutput, StoredChange } from "../src/messages.ts";
import { openModel } from "../src/model.ts";
import { atTop } from "../src/placing.ts";
import { printOps } from "../src/print.ts";
import { Random } from "../src/random.ts";
import type { Op } from "../src/run.ts";
import { shrink } from "../src/shrink.ts";
import { same, valueOf } from "../src/values.ts";
import { openCore } from "./fixture-core.ts";
import { findPlanted, plantedNames } from "./planted.ts";
import { isWide, range } from "./seeds.ts";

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
                ...atTop,
                fields: [{ name: "x", value: valueOf({ case: "text", value: text }) }],
              },
            },
          },
        ],
      },
    },
  ],
});

const withWhole = (bytes: Uint8Array, wrongFor: ReadonlyMap<number, number>): Uint8Array => {
  const entry = decodeEntry(bytes);

  if (!entry.ok) {
    throw new Error(entry.refusal.reason);
  }

  const { kind: edit } = entry.value;

  if (edit.case !== "edit") {
    throw new Error("an entry without an edit");
  }

  const changes = edit.value.changes.map((change): StoredChange => {
    if (change.kind.case !== "fieldSet") {
      return change;
    }

    const { field } = change.kind.value;
    const { kind } = field.value;
    const wrong = kind.case === "whole" ? wrongFor.get(kind.value) : undefined;

    return wrong === undefined
      ? change
      : {
          kind: {
            case: "fieldSet",
            value: {
              ...change.kind.value,
              field: { ...field, value: valueOf({ case: "whole", value: wrong }) },
            },
          },
        };
  });

  const encoded = encodeEntry({
    ...entry.value,
    kind: { case: "edit", value: { ...edit.value, changes } },
  });

  if (encoded.ok) {
    return encoded.bytes;
  }

  throw new Error(encoded.refusal.reason);
};

const isStrange = (input: Uint8Array): boolean =>
  Buffer.from(input).includes(Buffer.from("\u{10000}", "utf8"));

const confirmsEarly: OpenCore = () => openCore("confirmed_too_early");

const cannotOpen: OpenCore = () => {
  throw new TypeError("this core cannot be opened");
};

test.for(plantedNames)("a core that always stops is not taken for %s", (wrong) => {
  expect(() => findPlanted(stoppedCore, wrong)).toThrow("stopped instead of a wrong answer");
});

test("a correct core gives none of the planted mismatches", () => {
  expect(() => findPlanted(() => openCore(), "one_value")).toThrow("only: none");
});

test("any changed byte in any output is noticed", () => {
  const random = new Random(22);
  const tries = isWide ? 600 : 200;
  const counts = new Map<number, number>();
  let noticed = 0;

  for (let at = 0; at < tries; at += 1) {
    const seed = 1 + (at % 40);
    const ops = generate(seed, 25);

    if (!counts.has(seed)) {
      const counted = withOutput((output, count) => {
        counts.set(seed, count);

        return output;
      });

      expect(compare(counted, ops)).toBeNull();
    }

    const target = random.between(1, counts.get(seed) ?? 0);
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
      expect(failure, `output ${target} of seed ${seed}`).not.toBeNull();
      noticed += 1;
    }
  }

  expect(noticed).toBeGreaterThan(tries * 0.8);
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
  expect(printOps(short)).toBe(
    '  1. decide: A1/01 by ann: create card in the top 80 {x = "\u{10000}"}',
  );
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

  for (const seed of range(104, 115)) {
    const { found } = check(open, { seed, sequences: 1, steps: 60, fixed: false });

    if (found) {
      expect(exactSignatureOf(found.failure)).toBe(exactSignatureOf(found.first));
      places.add(found.first.where.replaceAll(/\[\d+\]/g, ""));
    }
  }

  expect([...places]).toContain("output.toStore.after");
  expect([...places]).toContain("output.answers.editNumber");
});

test("the first values stay, and other values at the same place are named as such", () => {
  const wrongFor = new Map([
    [128, 129],
    [1, 99],
  ]);

  const open = withOutput((bytes) => {
    const output = read(bytes);

    if (output.kind.case !== "toStore") {
      return bytes;
    }

    const entries = output.kind.value.entries.map((entry) => withWhole(entry, wrongFor));

    return write({ kind: { case: "toStore", value: { ...output.kind.value, entries } } });
  });

  for (const seed of isWide ? range(1, 200) : [1]) {
    const { found } = check(open, { seed, sequences: 1, steps: 60, fixed: false });

    if (found?.first.expected !== 128 || found.first.got !== 129) {
      continue;
    }

    expect(found.failure).toMatchObject({ expected: 128, got: 129 });
    expect(found.shorter?.failure).toMatchObject({ expected: 1, got: 99 });

    return;
  }

  throw new Error("no sequence failed first with 128");
});

test("a range with a seed that repeats another one is refused", () => {
  const plan = { sequences: 2, steps: 1, fixed: false };

  expect(() => check(openModel, { ...plan, seed: 2 ** 32 - 1 })).toThrow("the last seed is");
  expect(() => check(openModel, { ...plan, seed: Number.MAX_SAFE_INTEGER })).toThrow(
    "the last seed is",
  );
  expect(check(openModel, { ...plan, seed: 2 ** 32 - 2 }).passed.seeds).toBe(2);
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

const stored: Op = { tag: "stored", headOff: 0 };
const leftReading: Op = { tag: "read", copy: "changes", turn: "interrupted" };

test("a page of a left reading cannot say more when nothing is left", () => {
  const ops = [decide("a"), stored, leftReading];

  expect(compare(() => openCore(), ops)).toBeNull();

  expect(compare(() => openCore("more_on_last_page"), ops)).toMatchObject({
    step: 2,
    where: "pages.changes: more only when a part is left",
  });
});

test("a reading after a left one is checked again", () => {
  let answers = 0;

  const open = withOutput((bytes) => {
    const { kind } = read(bytes);

    if (kind.case !== "changes") {
      return bytes;
    }

    answers += 1;

    return answers === 3
      ? write({ kind: { case: "changes", value: { ...kind.value, objects: [], writers: [] } } })
      : bytes;
  });

  const ask: Op = { tag: "changes", after: "own", isLost: false };

  expect(compare(open, [ask, decide("a"), stored, leftReading, leftReading])).toMatchObject({
    step: 4,
    where: "pages.changes: the beginning of the answer: parts.length",
  });
});
