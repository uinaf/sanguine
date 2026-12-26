import { expect, test } from "vite-plus/test";

import { namesIn, readKnownNames, readNames } from "../src/names.ts";

const why =
  "A public name came, went or changed its kind. If you want that, run: node tools/pack/src/main.ts --accept-names";

test("the public names are the known ones", async () => {
  expect(await readNames(), why).toEqual(await readKnownNames());
});

test("a name is a type or a value, also when it comes from another file", () => {
  const source = `
    export type { A } from "./a.ts";
    export { type B, c, d as e } from "./b.ts";
    export interface F {}
    export class G {}
    export const h = 1;
    const inner = 2;
  `;

  expect(namesIn("entry.ts", source)).toEqual({
    ...{ A: "type", B: "type", F: "type", G: "value" },
    ...{ c: "value", e: "value", h: "value" },
  });
});

test("an entry that hides its names is refused", () => {
  expect(() => namesIn("entry.ts", 'export * from "./a.ts";')).toThrow("exports without a name");
});
