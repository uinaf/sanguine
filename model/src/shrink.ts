import type { Failure } from "./compare.ts"
import type { Change, Edit, NewField, Value } from "./messages.ts"
import type { Op } from "./run.ts"

export type Shrunk = { readonly ops: readonly Op[]; readonly failure: Failure }

export type Check = (ops: readonly Op[]) => Failure | null

export function shrink(ops: readonly Op[], first: Failure, check: Check, tries = 4000): Shrunk {
  let best: Shrunk = { ops: ops.slice(0, first.step + 1), failure: first }
  let left = tries

  const accept = (candidate: readonly Op[]): boolean => {
    if (left === 0) return false
    left -= 1
    const failure = check(candidate)
    if (!failure || part(failure) !== part(first)) return false
    best = { ops: candidate.slice(0, failure.step + 1), failure }
    return true
  }

  let improved = true
  while (improved && left > 0) {
    improved = false
    for (const simplify of passes) {
      let at = 0
      while (left > 0) {
        const candidate = simplify(best.ops, at)
        if (candidate === "end") break
        if (candidate !== "same" && accept(candidate)) improved = true
        else at += 1
      }
    }
  }
  return best
}

function part(failure: Failure): string {
  return failure.where.split(/[.[]/, 1)[0] ?? failure.where
}

type Pass = (ops: readonly Op[], at: number) => readonly Op[] | "same" | "end"

const passes: readonly Pass[] = [
  withoutRun(32),
  withoutRun(8),
  withoutRun(2),
  withoutRun(1),
  eachOp(simplerOps),
  eachEdit((edit) => [
    ...without(edit.changes).map((changes) => ({ ...edit, changes })),
    ...edit.changes.flatMap((change, at) =>
      simplerChanges(change).map((simpler) => ({ ...edit, changes: put(edit.changes, at, simpler) })),
    ),
  ]),
  renamed((edit) => [edit.client], (edit, from, to) => (edit.client === from ? { ...edit, client: to } : edit), ["A", "B", "C"]),
  renamed((edit) => [edit.author], (edit, from, to) => (edit.author === from ? { ...edit, author: to } : edit), ["ann", "bot"]),
  renamed(
    (edit) => edit.changes.map((change) => change.id),
    (edit, from, to) => ({
      ...edit,
      changes: edit.changes.map((change) => (change.id === from ? { ...change, id: to } : change)),
    }),
    ["card", "note", "box"],
  ),
  renumbered,
  eachEdit((edit) => (edit.oldestOpen === 1 ? [] : [{ ...edit, oldestOpen: 1 }])),
  redigested,
]

function withoutRun(size: number): Pass {
  return (ops, at) =>
    at * size >= ops.length ? "end" : [...ops.slice(0, at * size), ...ops.slice((at + 1) * size)]
}

function eachOp(simpler: (op: Op) => readonly Op[]): Pass {
  return choose((ops) =>
    ops.flatMap((op, at) => simpler(op).map((candidate) => () => put(ops, at, candidate))),
  )
}

function eachEdit(simpler: (edit: Edit) => readonly Edit[]): Pass {
  return eachOp((op) => {
    if (!("edits" in op)) return []
    return op.edits.flatMap((edit, at) =>
      simpler(edit).map((candidate) => ({ ...op, edits: put(op.edits, at, candidate) })),
    )
  })
}

function choose(candidates: (ops: readonly Op[]) => readonly (() => readonly Op[])[]): Pass {
  return (ops, at) => candidates(ops)[at]?.() ?? "end"
}

function simplerOps(op: Op): readonly Op[] {
  switch (op.tag) {
    case "decide":
    case "preview":
      return without(op.edits).map((edits) => ({ ...op, edits }))
    case "load": {
      const fewer = without(op.edits).map((edits) => ({ ...op, edits }))
      return op.damage === "none" ? fewer : [{ ...op, damage: "none" }, ...fewer]
    }
    case "stored":
      return op.headOff === 0 ? [] : [{ ...op, headOff: 0 }]
    case "dropped": {
      const plain: Op[] = op.headOff === 0 ? [] : [{ ...op, headOff: 0 }]
      return op.answer === "forget" ? plain : [...plain, { ...op, answer: "forget" }]
    }
    case "restart":
      return [
        ...(op.chunk === 0 ? [] : [{ ...op, chunk: 0 }]),
        ...(op.landed ? [{ ...op, landed: false }] : []),
      ]
  }
}

function simplerChanges(change: Change): readonly Change[] {
  if (change.tag === "delete") return []
  if (change.tag === "set") {
    const named: Change[] = change.name === "x" ? [] : [{ ...change, name: "x" }]
    return [...named, ...simplerValues(change.value).map((value) => ({ ...change, value }))]
  }
  const typed: Change[] = change.type === "t" ? [] : [{ ...change, type: "t" }]
  const fields = [
    ...without(change.fields),
    ...change.fields.flatMap((field, at) =>
      simplerFields(field).map((simpler) => put(change.fields, at, simpler)),
    ),
  ]
  return [...typed, ...fields.map((next) => ({ ...change, fields: next }))]
}

function simplerFields(field: NewField): readonly NewField[] {
  const named = field.name === "x" ? [] : [{ ...field, name: "x" }]
  return [...named, ...simplerValues(field.value).map((value) => ({ ...field, value }))]
}

function simplerValues(value: Value): readonly Value[] {
  const small: Value = { tag: "whole", value: 1 }
  switch (value.tag) {
    case "nothing":
      return []
    case "whole":
      return value.value === 1 ? [] : value.value === 2 ? [small] : [small, { tag: "whole", value: 2 }]
    case "flag":
      return [small]
    case "text":
      return value.value.length < 2
        ? [small]
        : [small, { tag: "text", value: value.value.slice(0, value.value.length >> 1) }]
    case "bytes":
      return value.value.length < 2
        ? [small]
        : [small, { tag: "bytes", value: value.value.slice(0, value.value.length >> 1) }]
  }
}

function renamed(
  names: (edit: Edit) => readonly string[],
  rename: (edit: Edit, from: string, to: string) => Edit,
  short: readonly string[],
): Pass {
  return choose((ops) => {
    const used = new Set(editsOf(ops).flatMap(names))
    const free = short.filter((name) => !used.has(name))
    const long = [...used].filter((name) => !short.includes(name))
    const to = free[0]
    if (to === undefined) return []
    return long.map((from) => () => mapEdits(ops, (edit) => rename(edit, from, to)))
  })
}

function renumbered(ops: readonly Op[], at: number): readonly Op[] | "same" | "end" {
  if (at > 0) return "end"
  const used = editsOf(ops).flatMap((edit) => [edit.number, edit.oldestOpen])
  const order = [...new Set(used)].sort((a, b) => a - b)
  if (order.every((number, index) => number === index + 1)) return "same"
  const small = (number: number): number => order.indexOf(number) + 1
  return mapEdits(ops, (edit) => ({
    ...edit,
    number: small(edit.number),
    oldestOpen: small(edit.oldestOpen),
  }))
}

function redigested(ops: readonly Op[], at: number): readonly Op[] | "same" | "end" {
  if (at > 0) return "end"
  const hex = (digest: Uint8Array): string => Buffer.from(digest).toString("hex")
  const order = [...new Set(editsOf(ops).map((edit) => hex(edit.digest)))]
  const small = (digest: Uint8Array): Uint8Array =>
    new Uint8Array([(order.indexOf(hex(digest)) + 1) & 255])
  if (editsOf(ops).every((edit) => hex(edit.digest) === hex(small(edit.digest)))) return "same"
  return mapEdits(ops, (edit) => ({ ...edit, digest: small(edit.digest) }))
}

function editsOf(ops: readonly Op[]): Edit[] {
  return ops.flatMap((op) => ("edits" in op ? op.edits : []))
}

function mapEdits(ops: readonly Op[], change: (edit: Edit) => Edit): readonly Op[] {
  return ops.map((op) => ("edits" in op ? { ...op, edits: op.edits.map(change) } : op))
}

function without<T>(list: readonly T[]): (readonly T[])[] {
  const halves =
    list.length > 3
      ? [list.slice(list.length >> 1), list.slice(0, list.length >> 1)]
      : []
  return [...halves, ...list.map((_, at) => list.toSpliced(at, 1))]
}

function put<T>(list: readonly T[], at: number, item: T): readonly T[] {
  return list.with(at, item)
}
