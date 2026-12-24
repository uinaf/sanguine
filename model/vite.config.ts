import { defineConfig } from "vite-plus";

export default defineConfig({
  run: {
    tasks: {
      verify: {
        command: "node src/main.ts --core src/blood.ts --sequences 100",
        cache: false,
        dependsOn: ["@sanguine.build/blood#build"],
      },
    },
  },
});
