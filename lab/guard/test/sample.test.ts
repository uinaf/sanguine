import { existsSync, writeFileSync } from "node:fs";
import { readFile } from "node:fs/promises";
import { join } from "node:path";

import { bigint, function_ as callable, parse } from "valibot";
import { assert, beforeEach, describe, expect, test, vi } from "vite-plus/test";

import { askAnotherProgram, multiply, multiplyAgain, multiplyLater } from "../sample/sample.ts";

const mark = join(import.meta.dirname, "../../../.cache/guard-mark");
let runs = 0;

test("the sample adds two numbers in Blood", async () => {
  const file = join(import.meta.dirname, "../sample/dist/sample.wasm");
  const { instance } = await WebAssembly.instantiate(await readFile(file), {});
  const add = parse(callable(), instance.exports["sample_add"]);

  expect(parse(bigint(), add(2, 3))).toBe(5n);
});

test("the sample multiplies two numbers in TypeScript", () => {
  const product = multiply(2, 3);

  if (product !== 6 && process.env["GUARD_REPORT"] !== undefined) {
    writeFileSync(mark, "");
  }

  expect(product).toBe(6);
});

test("no earlier break left something here", () => {
  multiply(2, 3);
  expect(existsSync(mark) ? "a mark" : "no mark").toBe("no mark");
});

test("the sample is counted once", () => {
  runs += multiply(1, 1);
  expect(runs).toBe(1);
});

test("the sample was counted before", () => {
  expect(runs * multiply(1, 1)).toBe(1);
});

test("the sample answers in time", async () => {
  expect(await multiplyLater(2, 3)).toBe(6);
}, 150);

test("the sample asks another program", () => {
  expect(askAnotherProgram()).toBe("6");
});

test("the sample multiplies in two rows", () => {
  expect([
    { row: "first", product: multiply(2, 3) },
    { row: "second", product: multiplyAgain(2, 3) },
  ]).toEqual([
    { row: "first", product: 6 },
    { row: "second", product: 6 },
  ]);
});

test("the sample multiplies in a loop", () => {
  for (const product of [multiply(2, 3), multiplyAgain(2, 3)]) {
    expect(product).toBe(6);
  }
});

test("the sample multiplies with its own expect", ({ expect: own }) => {
  own(multiply(2, 3)).toBe(6);
  own(multiplyAgain(2, 3)).toBe(6);
});

test("the sample multiplies without expect", () => {
  assert.equal(multiply(2, 3), 6);
  assert.equal(multiplyAgain(2, 3), 6);
});

test("the sample multiplies with expect and assert", () => {
  expect(multiply(2, 3)).toBe(6);
  assert.equal(multiply(3, 2), 6);
  assert.equal(multiplyAgain(2, 3), 6);
});

test("the sample multiplies twice at once", async () => {
  await Promise.all([
    expect(Promise.resolve(multiply(2, 3))).resolves.toBe(6),
    expect(Promise.resolve(multiplyAgain(2, 3))).resolves.toBe(6),
  ]);
});

async function checkLater(product: number): Promise<void> {
  await new Promise((resolve) => {
    setTimeout(resolve, product === 6 ? 50 : 1);
  });
  expect(product).toBe(6);
}

test("the sample multiplies in two helpers at once", async () => {
  await Promise.all([checkLater(multiply(2, 3)), checkLater(multiplyAgain(2, 3))]);
});

test("the sample multiplies in two helpers, one after the other", async () => {
  await checkLater(multiply(2, 3));
  await checkLater(multiplyAgain(2, 3));
});

async function refuseSix(product: number): Promise<number> {
  if (product === 6) {
    throw new Error("six is refused");
  }

  return product;
}

test("the sample is refused twice", async () => {
  await expect(refuseSix(multiply(2, 3))).rejects.toThrow("six is refused");
  await expect(refuseSix(multiplyAgain(2, 3))).rejects.toThrow("six is refused");
});

async function waitLater(product: number): Promise<void> {
  await new Promise((resolve) => {
    setTimeout(resolve, product === 6 ? 25 : 1);
  });
  await vi.waitFor(() => expect(product).toBe(6), { interval: 50, timeout: 80 });
}

async function waitUntilLater(product: number): Promise<void> {
  await new Promise((resolve) => {
    setTimeout(resolve, product === 6 ? 25 : 1);
  });
  await vi.waitUntil(
    () => {
      expect(product).toBe(6);

      return true;
    },
    { interval: 50, timeout: 80 },
  );
}

test("the sample is waited for twice at once", async () => {
  await Promise.all([waitLater(multiply(2, 3)), waitLater(multiplyAgain(2, 3))]);
});

test("the sample is waited for twice at once, until it is right", async () => {
  await Promise.all([waitUntilLater(multiply(2, 3)), waitUntilLater(multiplyAgain(2, 3))]);
});

test("the sample is waited for twice, one after the other", async () => {
  let attempts = 0;

  await vi.waitFor(
    () => {
      attempts += 1;
      expect(attempts).toBeGreaterThan(2);
    },
    { interval: 1 },
  );
  await waitLater(multiply(2, 3));
  await waitLater(multiplyAgain(2, 3));
});

test("the sample is asserted beside a waiting promise", async () => {
  const waiting = expect(Promise.resolve(6)).resolves;

  assert.equal(multiply(2, 3), 6);
  assert.equal(multiplyAgain(2, 3), 6);
  await waiting.toBe(6);
});

async function checkDeep(product: number, depth: number): Promise<void> {
  await Promise.resolve();

  if (depth > 0) {
    await checkDeep(product, depth - 1);
  } else {
    expect(product).toBe(6);
  }
}

test("the sample multiplies in a deep chain of helpers", async () => {
  await checkDeep(multiply(2, 3), 300);
  await checkDeep(multiplyAgain(2, 3), 300);
});

test("the sample is polled twice at once", async () => {
  await Promise.all(
    [multiply, multiplyAgain].map((each) =>
      expect.poll(() => each(2, 3), { timeout: 200 }).toBe(6),
    ),
  );
});

test("the sample multiplies in two promises that are built first", async () => {
  const [first, second] = [multiply(2, 3), multiplyAgain(2, 3)].map(
    (product) => expect(Promise.resolve(product)).resolves,
  );

  await Promise.all([first?.toBe(6), second?.toBe(6)]);
});

describe("after a hook", () => {
  beforeEach(() => {
    expect(multiply(2, 3)).toBe(6);
  });

  test("nothing is left to check", () => {
    expect(multiplyAgain(2, 3)).toBe(6);
  });
});
