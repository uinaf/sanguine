import { defineConfig } from "vite-plus";

/** The tests of this package once more, on the oldest Effect that it takes. */
export default defineConfig({
  resolve: { alias: { effect: "effect-oldest" } },
  test: { include: ["test/**/*.test.ts"], env: { EFFECT: "effect-oldest" } },
});
