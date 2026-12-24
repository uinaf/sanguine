import { defineConfig } from "vite-plus";

const wideRun = 4000;
const today = Math.floor(Date.now() / 86_400_000);

export default defineConfig({
  run: {
    tasks: {
      verify: {
        command: "node src/main.ts --core src/blood.ts --seed 3140 --sequences 34",
        cache: false,
        dependsOn: ["@sanguine.build/blood#build"],
      },
      wide: {
        command: [
          `node model/src/main.ts --core model/src/blood.ts --seed ${today * wideRun} --sequences ${wideRun}`,
          "MODEL_WIDE=1 vp test run model/test",
        ],
        cwd: "..",
        cache: false,
        dependsOn: ["@sanguine.build/blood#build"],
      },
    },
  },
});
