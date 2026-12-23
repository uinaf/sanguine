import { readFile } from "node:fs/promises";
import { join } from "node:path";

import { bigint, function_ as callable, parse } from "valibot";
import { expect, test } from "vite-plus/test";

const file = join(import.meta.dirname, "../../../blood/dist/placeholder.wasm");

test("the sample adds two numbers", async () => {
  const { instance } = await WebAssembly.instantiate(await readFile(file), {});
  const add = parse(callable(), instance.exports["placeholder_add"]);

  expect(parse(bigint(), add(2, 3))).toBe(5n);
});
