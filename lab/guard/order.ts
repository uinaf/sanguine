export type Step = { made: Error; inWait: boolean };

export type Order = "in turn" | "at once" | "unknown" | "unknown runner";

const vitestRunner = /\/vitest\/dist\/chunks\/run\.[^/]*$/u;

const ends =
  /\b(?:runTask|inWait) \(.*\/guard\/runner\.ts|at async [^ ]*\/vitest\/dist\/chunks\/run\.[^/]*$/u;

export function makeStep(inWait: boolean): Step {
  const { stackTraceLimit } = Error;

  Error.stackTraceLimit = Infinity;

  const step = { made: new Error("made here"), inWait };

  Error.stackTraceLimit = stackTraceLimit;

  return step;
}

/** The stack must reach the call of the test, or of the one open wait. A time limit hides `runTask`. */
export function orderOf(stack: string, inWait: boolean): Order {
  const lines = stack.split("\n");
  const end = lines.findIndex((line) => ends.test(line));

  if (end === -1) {
    return "unknown";
  }

  const isAlone = !lines.slice(0, end).some((line) => line.includes("at async Promise."));

  return isAlone && lines[end]?.includes("inWait (") === inWait ? "in turn" : "at once";
}

/** The first step is the call of the test itself. Without Vitest's runner in it, no stack is proof. */
export function orderOfAll(call: Step, steps: ReadonlyArray<Step>): Order {
  if (!(call.made.stack ?? "").split("\n").some((line) => vitestRunner.test(line))) {
    return "unknown runner";
  }

  const orders = steps.map(({ made, inWait }) => orderOf(made.stack ?? "", inWait));

  return (
    orders.find((each) => each === "at once") ??
    orders.find((each) => each !== "in turn") ??
    "in turn"
  );
}
