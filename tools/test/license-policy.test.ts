import { expect, test } from "vite-plus/test";

import { findBadLicenses } from "../license-policy.ts";

const refused = [
  "GPL-3.0-only",
  "AGPL-3.0-or-later",
  "MIT AND GPL-2.0-only",
  "GPL-2.0-only WITH Classpath-exception-2.0",
  "SEE LICENSE IN LICENSE.md",
  "UNLICENSED",
  "Unknown",
  "MPL-2.0",
];

const accepted = ["MIT", "(MIT OR GPL-3.0-only)", "Apache-2.0 WITH LLVM-exception", "MIT AND ISC"];

test.each(refused)("refuses %s", (license) => {
  expect(findBadLicenses([{ name: "planted", license }])).toHaveLength(1);
});

test.each(accepted)("accepts %s", (license) => {
  expect(findBadLicenses([{ name: "planted", license }])).toHaveLength(0);
});

test("an exception covers only its own package and license", () => {
  expect(
    findBadLicenses([
      { name: "lightningcss-linux-x64-gnu", license: "MPL-2.0" },
      { name: "lightningcss", license: "GPL-3.0-only" },
      { name: "not-lightningcss", license: "MPL-2.0" },
    ]).map(({ name }) => name),
  ).toEqual(["lightningcss", "not-lightningcss"]);
});
