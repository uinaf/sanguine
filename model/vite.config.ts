import { defineConfig } from "vite-plus";

import { replay } from "../tools/replay.ts";
import { verifyRange } from "./src/verify-range.ts";

const { seed, sequences } = verifyRange;
const wideRun = 4000;
const partOfIt = 1000;
const today = Math.floor(Date.now() / 86_400_000);

export default defineConfig({
  run: {
    tasks: {
      verify: {
        command: `node model/src/main.ts --core model/src/blood.ts --seed ${seed} --sequences ${sequences}`,
        cwd: "..",
        cache: replay,
        dependsOn: ["@sanguine.build/blood#build"],
      },
      wide: {
        command: `node model/src/main.ts --core model/src/blood.ts --seed ${today * wideRun} --sequences ${wideRun}`,
        cwd: "..",
        cache: false,
        dependsOn: ["@sanguine.build/blood#build"],
      },
      part: {
        command: `node model/src/main.ts --core model/src/blood.ts --seed ${today * wideRun} --sequences ${partOfIt}`,
        cwd: "..",
        cache: false,
        dependsOn: ["@sanguine.build/blood#build"],
      },
    },
  },
});
