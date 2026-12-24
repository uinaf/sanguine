import { expect, type RunnerTestCase, TestRunner } from "vite-plus/test";

export default class extends TestRunner {
  async runTask(test: RunnerTestCase): Promise<void> {
    try {
      await TestRunner.getTestFn(test)();
    } catch (error) {
      Object.assign(test.meta, { failedAssertion: expect.getState().assertionCalls });

      throw error;
    }
  }
}
