import type { Failure } from "./compare.ts"
import { objectLimit } from "./limits.ts"
import type { Answer, Core, CopyView, Entry, Input, OpenCore, StoredObject } from "./messages.ts"
import { Run } from "./run.ts"
import type { Op, Seen, Work } from "./run.ts"
import { same } from "./values.ts"

export const invariants = [
  "copies are equal while no group is open",
  "confirmed does not change while a group is open",
  "the same inputs give the same outputs",
  "a new core reads the same canvas from the log",
  "previews change nothing that lasts",
  "the shown copy is the confirmed one after other inputs",
  "an older preview leaves no trace",
  "an edit is saved at most once",
  "an object id is created at most once",
  "deleting one object is never refused for its size",
] as const
export type Invariant = (typeof invariants)[number]

export type Step = { readonly op: number; readonly input: Input | null; readonly seen: Seen }

type Recorded = {
  readonly steps: readonly Step[]
  readonly works: readonly Work[]
  readonly log: readonly Entry[]
}

export function checkInvariants(open: OpenCore, ops: readonly Op[]): Failure | null {
  let first: Recorded
  try {
    first = record(open, ops)
    return (
      checkSteps(first.steps) ??
      checkLog(first) ??
      checkReload(open, first) ??
      checkAgain(open, first)
    )
  } catch (error) {
    const got = error instanceof Error ? error.message : String(error)
    return { step: ops.length - 1, where: "the core stopped", expected: "an output", got }
  }
}

function broken(step: Step, where: Invariant, expected: unknown, got: unknown): Failure {
  return { step: step.op, where, expected, got }
}

function record(open: OpenCore, ops: readonly Op[]): Recorded {
  const run = new Run<Core>(open)
  const steps: Step[] = []
  const works: Work[] = []
  for (const [op, wanted] of ops.entries()) {
    const work = run.plan(wanted)
    works.push(work)
    steps.push(...play(run, op, work))
  }
  return { steps, works, log: run.log }
}

function play(run: Run<Core>, op: number, work: Work): Step[] {
  const steps: Step[] = []
  if (work.fresh) {
    run.restart()
    steps.push({ op, input: null, seen: run.look(nothing) })
  }
  for (const input of work.inputs) {
    steps.push({ op, input, seen: run.look(run.send(input)) })
  }
  return steps
}

const nothing = { toStore: [], answers: [], toSend: [], fault: null } as const

function checkSteps(steps: readonly Step[]): Failure | null {
  let isOpen = false
  let confirmed: CopyView | null = null
  let shown: readonly StoredObject[] = []
  for (const step of steps) {
    const { input, seen } = step
    if (seen.output.fault === null) {
      isOpen = input?.tag === "decide" && seen.output.toStore.length > 0
    }
    if (!isOpen && !same(seen.decided, seen.confirmed)) {
      return broken(
        step,
        "copies are equal while no group is open",
        seen.confirmed,
        seen.decided,
      )
    }
    if (isOpen && confirmed && !same(confirmed, seen.confirmed)) {
      return broken(
        step,
        "confirmed does not change while a group is open",
        confirmed,
        seen.confirmed,
      )
    }
    const faulty = seen.output.fault !== null
    const expected = faulty ? shown : seen.confirmed.objects
    if ((faulty || input?.tag !== "preview") && !same(expected, seen.shown)) {
      return broken(
        step,
        "the shown copy is the confirmed one after other inputs",
        expected,
        seen.shown,
      )
    }
    confirmed = seen.confirmed
    shown = seen.shown
    const refusedDelete = checkDelete(step)
    if (refusedDelete) return refusedDelete
  }
  return null
}

function checkDelete(step: Step): Failure | null {
  const { input, seen } = step
  if (input?.tag !== "decide") return null
  if (seen.output.answers.length !== input.edits.length) return null
  const above = seen.confirmed.objects.some((object) => sizeOf(object) > objectLimit)
  if (above) return null
  for (const [at, edit] of input.edits.entries()) {
    const answer = seen.output.answers[at]
    if (edit.changes.length !== 1 || edit.changes[0]?.tag !== "delete") continue
    if (answer?.tag !== "refused" || !answer.reason.endsWith("_too_large")) continue
    const settled = seen.decided.clients
      .find((client) => client.client === edit.client)
      ?.settled.find((one) => one.number === edit.number)
    if (settled && !same(settled.digest, edit.digest)) continue
    return broken(step, "deleting one object is never refused for its size", "any other", answer)
  }
  return null
}

function sizeOf(object: StoredObject): number {
  let size = 256 + Buffer.byteLength(object.id) + Buffer.byteLength(object.type)
  for (const { name, value } of object.fields) {
    size += 256 + Buffer.byteLength(name)
    if (value.tag === "text") size += Buffer.byteLength(value.value)
    if (value.tag === "bytes") size += value.value.length
  }
  return size
}

function checkLog({ steps, log }: Recorded): Failure | null {
  const last = steps.at(-1)
  if (!last) return null
  const places = new Map<string, number>()
  const created = new Set<string>()
  for (const entry of log) {
    const key = JSON.stringify([entry.client, entry.number])
    const place = places.get(key)
    if (place !== undefined) {
      return broken(last, "an edit is saved at most once", place, entry.position)
    }
    places.set(key, entry.position)
    for (const change of entry.changes) {
      if (change.tag !== "created") continue
      if (created.has(change.id)) {
        return broken(last, "an object id is created at most once", "one create", change.id)
      }
      created.add(change.id)
    }
  }
  return null
}

function checkReload(open: OpenCore, { steps, log }: Recorded): Failure | null {
  const last = steps.at(-1)
  if (!last) return null
  const name = "a new core reads the same canvas from the log"
  const fresh = open()
  const { fault } = fresh.step({ tag: "load", entries: log })
  if (fault !== null) return broken(last, name, "no fault", fault)
  const now = fresh.view("confirmed")
  const { confirmed } = last.seen
  const content = ({ head, objects, deleted }: CopyView) => ({ head, objects, deleted })
  if (!same(content(confirmed), content(now))) {
    return broken(last, name, content(confirmed), content(now))
  }
  const answers = new Map<string, Answer>()
  for (const { client, floor, settled } of now.clients) {
    if (floor !== 1) return broken(last, name, "floor 1", floor)
    for (const { number, digest, answer } of settled) {
      if (answer.tag !== "saved") return broken(last, name, "only saved numbers", answer)
      answers.set(JSON.stringify([client, number, [...digest]]), answer)
    }
  }
  for (const { client, settled } of confirmed.clients) {
    for (const { number, digest, answer } of settled) {
      const again = answers.get(JSON.stringify([client, number, [...digest]]))
      if (answer.tag === "saved" && !same(answer, again)) return broken(last, name, answer, again)
    }
  }
  return null
}

function checkAgain(open: OpenCore, first: Recorded): Failure | null {
  const variants: readonly {
    readonly name: Invariant
    readonly keep: (step: Step, next: Step | undefined) => boolean
    readonly shownToo: boolean
  }[] = [
    { name: "the same inputs give the same outputs", keep: () => true, shownToo: true },
    {
      name: "previews change nothing that lasts",
      keep: ({ input }) => input?.tag !== "preview",
      shownToo: false,
    },
    {
      name: "an older preview leaves no trace",
      keep: ({ input, seen }, next) =>
        !(
          input?.tag === "preview" &&
          seen.output.fault === null &&
          next?.input?.tag === "preview" &&
          next.seen.output.fault === null
        ),
      shownToo: true,
    },
  ]
  for (const { name, keep, shownToo } of variants) {
    let core = open()
    for (const [at, step] of first.steps.entries()) {
      if (step.input === null) {
        core = open()
        continue
      }
      if (!keep(step, first.steps[at + 1])) continue
      const output = core.step(step.input)
      const again = {
        output,
        decided: core.view("decided"),
        confirmed: core.view("confirmed"),
        shown: shownToo ? core.shown() : step.seen.shown,
      }
      if (!same(step.seen, again)) return broken(step, name, step.seen, again)
    }
  }
  return null
}
