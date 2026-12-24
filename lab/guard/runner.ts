import { expect, type RunnerTestCase, TestRunner } from "vite-plus/test";

export default class extends TestRunner {
  async runTask(test: RunnerTestCase): Promise<void> {
    try {
      await TestRunner.getTestFn(test)();
    } catch (error) {
      const [imported, local] = [expect, test.context.expect].map(
        (each) => each.getState().assertionCalls,
      );

      Object.assign(test.meta, { failedAssertion: (imported ?? 0) + (local ?? 0) });

      throw error;
    }
  }
}
