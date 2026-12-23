import { objectLimit } from "./limits.ts"
import type { Entry, StoredChange, StoredField, Value } from "./messages.ts"

export const damages = [
  "none",
  "position_low",
  "position_high",
  "no_changes",
  "number_twice",
  "replaced_value",
  "replaced_writer",
  "deleted_value",
  "deleted_writer",
  "deleted_order",
  "deleted_field_missing",
  "created_field_twice",
  "above_object_limit",
] as const
export type Damage = (typeof damages)[number]

export function damage(entries: readonly Entry[], kind: Damage): readonly Entry[] {
  const last = entries.at(-1)
  if (!last || kind === "none") return entries
  const before = entries.slice(0, -1)
  if (kind === "position_low") return [...before, { ...last, position: last.position - 1 }]
  if (kind === "position_high") return [...before, { ...last, position: last.position + 1 }]
  if (kind === "no_changes") return [...before, { ...last, changes: [] }]
  if (kind === "number_twice") {
    const other = before.at(-1)
    if (!other) return entries
    return [...before, { ...last, client: other.client, number: other.number }]
  }
  const at = last.changes.findLastIndex((change) => damageChange(change, kind) !== null)
  const changes = last.changes.map((change, index) =>
    index === at ? (damageChange(change, kind) ?? change) : change,
  )
  return [...before, { ...last, changes }]
}

type ChangeDamage = Exclude<
  Damage,
  "none" | "position_low" | "position_high" | "no_changes" | "number_twice"
>

function damageChange(change: StoredChange, kind: ChangeDamage): StoredChange | null {
  switch (kind) {
    case "replaced_value":
      return change.tag === "set" ? { ...change, replaced: otherValue(change.replaced) } : null
    case "replaced_writer":
      return change.tag === "set"
        ? { ...change, replacedWriter: change.replacedWriter === null ? "nobody" : null }
        : null
    case "deleted_value":
      return damageFields(change, 1, ([first, ...rest]) => [
        { ...first, value: otherValue(first.value) },
        ...rest,
      ])
    case "deleted_writer":
      return damageFields(change, 1, ([first, ...rest]) => [
        { ...first, writer: `${first.writer}?` },
        ...rest,
      ])
    case "deleted_order":
      return damageFields(change, 2, (fields) => fields.toReversed())
    case "deleted_field_missing":
      return damageFields(change, 1, ([, ...rest]) => rest)
    case "created_field_twice": {
      const first = change.tag === "created" ? change.fields[0] : undefined
      return change.tag === "created" && first
        ? { ...change, fields: [...change.fields, first] }
        : null
    }
    case "above_object_limit":
      return change.tag === "set"
        ? { ...change, value: { tag: "text", value: "x".repeat(objectLimit) } }
        : null
  }
}

function damageFields(
  change: StoredChange,
  atLeast: number,
  edit: (fields: readonly [StoredField, ...StoredField[]]) => StoredField[],
): StoredChange | null {
  if (change.tag !== "deleted" || change.object.fields.length < atLeast) return null
  const [first, ...rest] = change.object.fields
  if (!first) return null
  return { ...change, object: { ...change.object, fields: edit([first, ...rest]) } }
}

function otherValue(value: Value): Value {
  return value.tag === "nothing" ? { tag: "flag", value: false } : { tag: "nothing" }
}
