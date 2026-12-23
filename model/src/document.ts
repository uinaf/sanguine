import { objectLimit } from "./limits.ts"
import type { Change, NewField, Reason, StoredChange, StoredObject, Value } from "./messages.ts"
import { byBytes, textSize } from "./values.ts"

type Field = { readonly value: Value; readonly writer: string }
type DocumentObject = { readonly type: string; readonly fields: ReadonlyMap<string, Field> }

export type Document = {
  readonly objects: ReadonlyMap<string, DocumentObject>
  readonly deleted: ReadonlySet<string>
}

export const emptyDocument: Document = { objects: new Map(), deleted: new Set() }

type Changed =
  | { readonly tag: "changed"; readonly document: Document; readonly stored: StoredChange }
  | { readonly tag: "refused"; readonly reason: Reason }

export type ChangedAll =
  | {
      readonly tag: "changed"
      readonly document: Document
      readonly stored: readonly StoredChange[]
    }
  | { readonly tag: "refused"; readonly reason: Reason }

export type SizeCheck = "check_sizes" | "any_size"

export function applyChanges(
  before: Document,
  changes: readonly Change[],
  author: string,
  sizes: SizeCheck,
): ChangedAll {
  let document = before
  const stored: StoredChange[] = []
  for (const change of changes) {
    const result = applyChange(document, change, author, sizes)
    if (result.tag === "refused") return result
    document = result.document
    stored.push(result.stored)
  }
  return { tag: "changed", document, stored }
}

function applyChange(
  document: Document,
  change: Change,
  author: string,
  sizes: SizeCheck,
): Changed {
  const tooLarge = (type: string, fields: readonly NewField[]) =>
    sizes === "check_sizes" && objectSize(change.id, type, fields) > objectLimit

  if (document.deleted.has(change.id)) return refused("object_deleted")
  const object = document.objects.get(change.id)

  if (change.tag === "create") {
    if (object) return refused("object_exists")
    const names = new Set(change.fields.map((field) => field.name))
    if (names.size < change.fields.length) return refused("field_twice")
    if (tooLarge(change.type, change.fields)) return refused("object_too_large")
    const fields = new Map(
      change.fields.map(({ name, value }) => [name, { value, writer: author }] as const),
    )
    return {
      tag: "changed",
      document: withObject(document, change.id, { type: change.type, fields }),
      stored: { tag: "created", id: change.id, type: change.type, fields: change.fields },
    }
  }

  if (!object) return refused("object_missing")

  if (change.tag === "set") {
    const replaced = object.fields.get(change.name)
    const fields = new Map(object.fields).set(change.name, { value: change.value, writer: author })
    const named = [...fields].map(([name, { value }]) => ({ name, value }))
    if (tooLarge(object.type, named)) return refused("object_too_large")
    return {
      tag: "changed",
      document: withObject(document, change.id, { ...object, fields }),
      stored: {
        tag: "set",
        id: change.id,
        name: change.name,
        value: change.value,
        replaced: replaced?.value ?? { tag: "nothing" },
        replacedWriter: replaced?.writer ?? null,
      },
    }
  }

  const objects = new Map(document.objects)
  objects.delete(change.id)
  return {
    tag: "changed",
    document: { objects, deleted: new Set(document.deleted).add(change.id) },
    stored: { tag: "deleted", object: viewObject(change.id, object) },
  }
}

export function objectSize(id: string, type: string, fields: readonly NewField[]): number {
  return fields.reduce(
    (size, field) => size + 256 + textSize(field.name) + valueSize(field.value),
    256 + textSize(id) + textSize(type),
  )
}

export function entrySize(changes: readonly StoredChange[]): number {
  return changes.reduce((size, change) => size + storedSize(change), 1024)
}

function storedSize(change: StoredChange): number {
  switch (change.tag) {
    case "created":
      return objectSize(change.id, change.type, change.fields)
    case "set":
      return (
        256 +
        textSize(change.id) +
        textSize(change.name) +
        valueSize(change.value) +
        valueSize(change.replaced)
      )
    case "deleted":
      return objectSize(change.object.id, change.object.type, change.object.fields)
  }
}

export function valueSize(value: Value): number {
  if (value.tag === "text") return textSize(value.value)
  if (value.tag === "bytes") return value.value.length
  return 0
}

export function requestOf(stored: StoredChange): Change {
  switch (stored.tag) {
    case "created":
      return { tag: "create", id: stored.id, type: stored.type, fields: stored.fields }
    case "set":
      return { tag: "set", id: stored.id, name: stored.name, value: stored.value }
    case "deleted":
      return { tag: "delete", id: stored.object.id }
  }
}

export function viewObjects(document: Document): StoredObject[] {
  return [...document.objects]
    .sort(([a], [b]) => byBytes(a, b))
    .map(([id, object]) => viewObject(id, object))
}

function viewObject(id: string, object: DocumentObject): StoredObject {
  const fields = [...object.fields]
    .sort(([a], [b]) => byBytes(a, b))
    .map(([name, field]) => ({ name, value: field.value, writer: field.writer }))
  return { id, type: object.type, fields }
}

function withObject(document: Document, id: string, object: DocumentObject): Document {
  return { ...document, objects: new Map(document.objects).set(id, object) }
}

function refused(reason: Reason): Changed {
  return { tag: "refused", reason }
}
