import { bigint, function_ as callable, parse } from "valibot";
import { expect, test } from "vite-plus/test";

import { readBuilt } from "../../../tools/built.ts";
import { multiply, multiplyLater } from "../sample/sample.ts";

test("the sample adds two numbers in Blood", async () => {
  const file = await readBuilt("sample");
  const { instance } = await WebAssembly.instantiate(file, {});
  const add = parse(callable(), instance.exports["sample_add"]);

  expect(parse(bigint(), add(2, 3))).toBe(5n);
});

test("the sample multiplies two numbers in TypeScript", () => {
  expect(multiply(2, 3)).toBe(6);
});

test("the sample answers in time", async () => {
  expect(await multiplyLater(2, 3)).toBe(6);
}, 150);
