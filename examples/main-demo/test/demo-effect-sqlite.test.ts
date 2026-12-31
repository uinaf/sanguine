import { test } from "vite-plus/test";

import { demoWays, mainDemo } from "./demo-ways.ts";

test.each(demoWays.effectSqlite)("$name: the main demo gets exactly as far as its mark", mainDemo);
