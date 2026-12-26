import { defineConfig } from "vite-plus";

/**
 * The tests of this package once more, on the oldest Effect that it takes. Those in a real browser
 * and in `workerd` run once, on the newest.
 */
export default defineConfig({
  run: {
    tasks: {
      verify: {
        command: "vp test run",
        cache: false,
        dependsOn: ["@sanguine.build/blood#build"],
      },
    },
  },
  resolve: { alias: { effect: "effect-oldest" } },
  test: {
    include: ["test/**/*.test.ts"],
    globalSetup: "../../tools/run-folder.ts",
    exclude: ["test/{browser,cloudflare,runs}.test.ts"],
    env: { EFFECT: "effect-oldest" },
    testTimeout: 120_000,
    hookTimeout: 120_000,
    expect: { poll: { timeout: 30_000 } },
  },
});
