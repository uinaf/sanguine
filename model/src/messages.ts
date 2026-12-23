export type Value =
  | { readonly tag: "nothing" }
  | { readonly tag: "flag"; readonly value: boolean }
  | { readonly tag: "whole"; readonly value: number }
  | { readonly tag: "text"; readonly value: string }
  | { readonly tag: "bytes"; readonly value: Uint8Array }

export type NewField = { readonly name: string; readonly value: Value }
export type StoredField = NewField & { readonly writer: string }
export type StoredObject = {
  readonly id: string
  readonly type: string
  readonly fields: readonly StoredField[]
}

export type Change =
  | {
      readonly tag: "create"
      readonly id: string
      readonly type: string
      readonly fields: readonly NewField[]
    }
  | { readonly tag: "set"; readonly id: string; readonly name: string; readonly value: Value }
  | { readonly tag: "delete"; readonly id: string }

export type StoredChange =
  | {
      readonly tag: "created"
      readonly id: string
      readonly type: string
      readonly fields: readonly NewField[]
    }
  | {
      readonly tag: "set"
      readonly id: string
      readonly name: string
      readonly value: Value
      readonly replaced: Value
      readonly replacedWriter: string | null
    }
  | { readonly tag: "deleted"; readonly object: StoredObject }

export type Edit = {
  readonly client: string
  readonly number: number
  readonly digest: Uint8Array
  readonly oldestOpen: number
  readonly author: string
  readonly changes: readonly Change[]
}

export type Entry = {
  readonly position: number
  readonly author: string
  readonly client: string
  readonly number: number
  readonly digest: Uint8Array
  readonly changes: readonly StoredChange[]
}

export const reasons = [
  "number_reused",
  "no_changes",
  "canvas_full",
  "object_deleted",
  "object_exists",
  "object_missing",
  "field_twice",
  "object_too_large",
  "edit_too_large",
  "unavailable",
  "too_large",
] as const
export type Reason = (typeof reasons)[number]

export type Answer =
  | {
      readonly tag: "saved"
      readonly client: string
      readonly number: number
      readonly position: number
    }
  | {
      readonly tag: "refused"
      readonly client: string
      readonly number: number
      readonly reason: Reason
    }
  | { readonly tag: "forgotten"; readonly client: string; readonly number: number }

export const faults = [
  "batch_open",
  "no_batch",
  "wrong_head",
  "wrong_position",
  "bad_entry",
] as const
export type Fault = (typeof faults)[number]

export const dropAnswers = ["forget", "unavailable", "too_large"] as const
export type DropAnswer = (typeof dropAnswers)[number]

export type Input =
  | { readonly tag: "load"; readonly entries: readonly Entry[] }
  | { readonly tag: "decide"; readonly edits: readonly Edit[] }
  | { readonly tag: "stored"; readonly head: number }
  | { readonly tag: "dropped"; readonly head: number; readonly answer: DropAnswer }
  | { readonly tag: "preview"; readonly edits: readonly Edit[] }

export type Output = {
  readonly toStore: readonly Entry[]
  readonly answers: readonly Answer[]
  readonly toSend: readonly Entry[]
  readonly fault: Fault | null
}

export type SettledView = {
  readonly number: number
  readonly digest: Uint8Array
  readonly answer: Answer
}
export type ClientView = {
  readonly client: string
  readonly floor: number
  readonly settled: readonly SettledView[]
}
export type CopyView = {
  readonly head: number
  readonly objects: readonly StoredObject[]
  readonly deleted: readonly string[]
  readonly clients: readonly ClientView[]
}

export interface Core {
  step(input: Input): Output
  view(copy: "decided" | "confirmed"): CopyView
  shown(): readonly StoredObject[]
}

export type OpenCore = () => Core
