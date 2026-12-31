import { defineConfig } from "vite-plus";

import { replay } from "../tools/replay.ts";
import { verifyRange } from "./src/verify-range.ts";

const { seed, sequences } = verifyRange;
const verify = `node model/src/main.ts --core model/src/blood.ts --seed ${seed} --sequences ${sequences}`;
const parts = 5;
const wideRun = 4000;
const partOfIt = 1000;
const today = Math.floor(Date.now() / 86_400_000);

export default defineConfig({
  run: {
    tasks: {
      verify: {
        command: verify,
        cwd: "..",
        cache: replay,
        dependsOn: ["@sanguine.build/blood#build"],
      },
      ...Object.fromEntries(
        Array.from({ length: parts }, (_, index) => [
          `part-${index + 1}`,
          {
            command: `${verify} --part ${index + 1}/${parts}`,
            cwd: "..",
            cache: { ...replay, output: [`.sanguine/model/${index + 1}.json`] },
            dependsOn: ["@sanguine.build/blood#build"],
          },
        ]),
      ),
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
