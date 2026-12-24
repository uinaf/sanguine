import { relative } from "node:path";

import type { Reporter, TestModule } from "vite-plus/test/node";

const most = 5;
const leastMs = 1000;

export default class implements Reporter {
  onTestRunEnd(modules: ReadonlyArray<TestModule>): void {
    const slowest = modules
      .flatMap((each) => [...each.children.allTests()])
      .flatMap((test) => {
        const ms = test.diagnostic()?.duration ?? 0;

        return ms < leastMs ? [] : [{ test, ms }];
      })
      .toSorted((left, right) => right.ms - left.ms)
      .slice(0, most);

    if (slowest.length > 0) {
      console.log("The slowest tests:");
    }

    for (const { test, ms } of slowest) {
      const file = relative(process.cwd(), test.module.moduleId);

      console.log(`  ${(ms / 1000).toFixed(1)} s  ${file} > ${test.fullName}`);
    }
  }
}
