import type { Input, OpenCore } from "./messages.ts"
import { openModel } from "./model.ts"
import type { Model } from "./model.ts"
import { Run } from "./run.ts"
import type { Op, Seen } from "./run.ts"
import { findDifference } from "./values.ts"

export type Failure = {
  readonly step: number
  readonly where: string
  readonly expected: unknown
  readonly got: unknown
}

export type Watch = (model: Model, op: Op, input: Input, step: () => Seen) => Seen

const justStep: Watch = (_model, _op, _input, step) => step()

export function compare(
  open: OpenCore,
  ops: readonly Op[],
  watch: Watch = justStep,
): Failure | null {
  const model = new Run(openModel)
  const core = new Run(open)

  for (const [step, op] of ops.entries()) {
    const work = model.plan(op)
    if (work.fresh) {
      model.restart()
      const stopped = whenStopped(step, () => core.restart())
      if (stopped) return stopped
    }
    for (const input of work.inputs) {
      const expected = watch(model.core, op, input, () => model.look(model.send(input)))
      let got: Seen | null = null
      const stopped = whenStopped(step, () => {
        got = core.look(core.send(input))
      })
      if (stopped) return stopped
      const found = findDifference(expected, got)
      if (found) return { step, where: found.path, expected: found.model, got: found.core }
    }
  }
  return null
}

function whenStopped(step: number, work: () => void): Failure | null {
  try {
    work()
    return null
  } catch (error) {
    const got = error instanceof Error ? error.message : String(error)
    return { step, where: "the core stopped", expected: "an output", got }
  }
}
