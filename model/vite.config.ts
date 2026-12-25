import { defineConfig } from "vite-plus";

import { verifyRange } from "./src/verify-range.ts";

const { seed, sequences } = verifyRange;
const wideRun = 4000;
const today = Math.floor(Date.now() / 86_400_000);

export default defineConfig({
  run: {
    tasks: {
      verify: {
        command: `node model/src/main.ts --core model/src/blood.ts --seed ${seed} --sequences ${sequences}`,
        cwd: "..",
        cache: false,
        dependsOn: ["@sanguine.build/blood#build"],
      },
      "wide-compare": {
        command: `node model/src/main.ts --core model/src/blood.ts --seed ${today * wideRun} --sequences ${wideRun}`,
        cwd: "..",
        cache: false,
        dependsOn: ["@sanguine.build/blood#build"],
      },
      "wide-cases": {
        command: "node model/src/main.ts --core model/src/blood.ts --sequences 0 --wide --partial",
        cwd: "..",
        cache: false,
        dependsOn: ["@sanguine.build/blood#build"],
      },
      "wide-test": {
        command: "MODEL_WIDE=1 vp test run model/test",
        cwd: "..",
        cache: false,
        dependsOn: ["@sanguine.build/blood#build"],
      },
      wide: {
        command: "echo The wide run is through",
        cache: false,
        dependsOn: ["wide-compare", "wide-cases", "wide-test"],
      },
    },
  },
});
