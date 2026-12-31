import { readFileSync } from "node:fs";
import { parse } from "valibot";

import { check } from "./check.ts";
import { Capture } from "./evidence.ts";

try {
  const result = check(parse(Capture, JSON.parse(readFileSync(0, "utf8"))));
  console.log(JSON.stringify(result));
  process.exitCode = result.code;
} catch (error) {
  console.error("Cannot check the capture", error);
  process.exitCode = 2;
}
