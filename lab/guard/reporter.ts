import { writeFileSync } from "node:fs";

import type { Reporter, SerializedError, TestModule } from "vite-plus/test/node";

export default class implements Reporter {
  onTestRunEnd(
    modules: ReadonlyArray<TestModule>,
    unhandled: ReadonlyArray<SerializedError>,
    reason: string,
  ): void {
    const file = process.env["GUARD_REPORT"];

    if (file === undefined) {
      throw new Error("the guard must name its report in GUARD_REPORT");
    }

    const beside = [
      ...unhandled,
      ...modules.flatMap((each) => [
        ...each.errors(),
        ...[...each.children.allSuites()].flatMap((suite) => suite.errors()),
      ]),
    ];

    const tests = modules.flatMap((each) =>
      [...each.children.allTests()].flatMap((test) => {
        const { state, errors = [] } = test.result();

        return state === "skipped"
          ? []
          : [
              {
                file: each.moduleId,
                name: test.fullName,
                state,
                meta: test.meta(),
                errors: errors.map(({ name, message, expected, actual, code, stacks }) => ({
                  name,
                  message,
                  expected,
                  actual,
                  code,
                  thrownIn: stacks?.find(
                    ({ file: place }) => !place.endsWith("/lab/guard/runner.ts"),
                  )?.file,
                })),
              },
            ];
      }),
    );

    writeFileSync(
      file,
      JSON.stringify({ reason, beside: beside.map(({ message }) => message), tests }),
    );
  }
}
