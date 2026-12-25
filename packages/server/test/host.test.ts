import { join } from "node:path";

import { onTestFinished } from "vite-plus/test";

import { startProcess } from "../../testing/src/process.ts";
import { newFolder } from "./harness.ts";
import { testHost } from "./host-suite.ts";

testHost("on this computer", async (port) => {
  const folder = newFolder();

  const launch = () =>
    startProcess(join(import.meta.dirname, "local-host.ts"), {
      ...{ cwd: folder, args: [String(port)], env: { NODE_NO_WARNINGS: "1" } },
    });

  let running = launch();

  onTestFinished(() => {
    running.kill("SIGKILL");
  });
  await running.ready;

  return {
    said: () => running.texts.output,
    kill: async () => {
      running.kill("SIGKILL");
      await running.ended;
    },
    start: async () => {
      running = launch();
      await running.ready;
    },
  };
});
