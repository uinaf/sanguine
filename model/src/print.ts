import type { Failure } from "./compare.ts"
import type { Change, Edit, Value } from "./messages.ts"
import type { Op } from "./run.ts"

export function printOps(ops: readonly Op[]): string {
  return ops.map((op, at) => `${at + 1}. ${printOp(op)}`).join("\n")
}

export function printFailure(failure: Failure): string {
  return [
    `step ${failure.step + 1}, ${failure.where}`,
    `  expected ${show(failure.expected)}`,
    `  got      ${show(failure.got)}`,
  ].join("\n")
}

export function printOp(op: Op): string {
  switch (op.tag) {
    case "decide":
    case "preview":
      return `${op.tag}: ${printEdits(op.edits)}`
    case "load": {
      const damage = op.damage === "none" ? "" : `, damaged: ${op.damage}`
      return `load entries of another server${damage}: ${printEdits(op.edits)}`
    }
    case "stored":
      return `stored${printHead(op.headOff)}`
    case "dropped":
      return `dropped, ${op.answer}${printHead(op.headOff)}`
    case "restart": {
      const parts = op.chunk === 0 ? "" : `, ${op.chunk} entries at a time`
      const landed = op.landed ? ", the last group was stored" : ""
      return `new core loads the log${landed}${parts}`
    }
  }
}

function printHead(off: number): string {
  return off === 0 ? "" : `, with a head that is ${off > 0 ? `${off} too high` : `${-off} too low`}`
}

function printEdits(edits: readonly Edit[]): string {
  return edits.length === 0 ? "no edits" : edits.map(printEdit).join(" | ")
}

function printEdit(edit: Edit): string {
  const digest = Buffer.from(edit.digest).toString("hex")
  const open = edit.oldestOpen === 1 ? "" : `, oldest open ${edit.oldestOpen}`
  const changes = edit.changes.length === 0 ? "no changes" : printRepeated(edit.changes)
  return `${JSON.stringify(edit.client)} ${edit.number}/${digest}${open} by ${JSON.stringify(edit.author)}: ${changes}`
}

function printRepeated(changes: readonly Change[]): string {
  const groups: { text: string; times: number }[] = []
  for (const change of changes) {
    const text = printChange(change)
    const last = groups.at(-1)
    if (last?.text === text) last.times += 1
    else groups.push({ text, times: 1 })
  }
  return groups.map(({ text, times }) => (times === 1 ? text : `${times} times ${text}`)).join(", ")
}

function printChange(change: Change): string {
  const id = JSON.stringify(change.id)
  switch (change.tag) {
    case "create": {
      const fields = change.fields.map(
        ({ name, value }) => `${JSON.stringify(name)} = ${printValue(value)}`,
      )
      return `create ${id} {${fields.join(", ")}}`
    }
    case "set":
      return `set ${id}.${JSON.stringify(change.name)} = ${printValue(change.value)}`
    case "delete":
      return `delete ${id}`
  }
}

function printValue(value: Value): string {
  return value.tag === "nothing" ? "nothing" : show(value.value)
}

function show(value: unknown): string {
  if (value === undefined) return "nothing there"
  if (value instanceof Uint8Array) return shorten(`bytes ${Buffer.from(value).toString("hex")}`)
  if (typeof value === "string") return shorten(JSON.stringify(value))
  return shorten(
    JSON.stringify(value, (_, part: unknown) =>
      part instanceof Uint8Array ? `bytes ${Buffer.from(part).toString("hex")}` : part,
    ),
  )
}

function shorten(text: string): string {
  return text.length <= 200 ? text : `${text.slice(0, 60)}… (${text.length} characters)`
}
