const utf8 = new TextEncoder()

export function textSize(text: string): number {
  return Buffer.byteLength(text, "utf8")
}

export function byBytes(a: string, b: string): number {
  return Buffer.compare(utf8.encode(a), utf8.encode(b))
}

export type Difference = {
  readonly path: string
  readonly model: unknown
  readonly core: unknown
}

export function findDifference(model: unknown, core: unknown, path = ""): Difference | null {
  if (Object.is(model, core)) return null
  if (model instanceof Uint8Array && core instanceof Uint8Array) {
    return Buffer.compare(model, core) === 0 ? null : { path, model, core }
  }
  if (Array.isArray(model) && Array.isArray(core)) {
    for (let at = 0; at < Math.min(model.length, core.length); at += 1) {
      const found = findDifference(model[at], core[at], `${path}[${at}]`)
      if (found) return found
    }
    if (model.length === core.length) return null
    return { path: `${path}.length`, model: model.length, core: core.length }
  }
  if (isRecord(model) && isRecord(core)) {
    for (const key of new Set([...Object.keys(model), ...Object.keys(core)])) {
      const found = findDifference(model[key], core[key], path === "" ? key : `${path}.${key}`)
      if (found) return found
    }
    return null
  }
  return { path, model, core }
}

export function same(a: unknown, b: unknown): boolean {
  return findDifference(a, b) === null
}

function isRecord(value: unknown): value is Record<string, unknown> {
  return (
    typeof value === "object" &&
    value !== null &&
    !Array.isArray(value) &&
    !(value instanceof Uint8Array)
  )
}
