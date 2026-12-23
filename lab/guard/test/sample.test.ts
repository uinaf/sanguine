import { readFile } from "node:fs/promises";
import { join } from "node:path";

import { bigint, function_ as callable, parse } from "valibot";
import { expect, test } from "vite-plus/test";

import { multiply } from "../sample/sample.ts";

test("the sample adds two numbers in Blood", async () => {
  const file = join(import.meta.dirname, "../sample/dist/sample.wasm");
  const { instance } = await WebAssembly.instantiate(await readFile(file), {});
  const add = parse(callable(), instance.exports["sample_add"]);

  expect(parse(bigint(), add(2, 3))).toBe(5n);
});

test("the sample multiplies two numbers in TypeScript", () => {
  expect(multiply(2, 3)).toBe(6);
});
