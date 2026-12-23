import type { Damage } from "./damage.ts"
import { damages } from "./damage.ts"
import { entrySize, objectSize } from "./document.ts"
import { entryLimit, lastNumber, objectLimit } from "./limits.ts"
import { faults, reasons } from "./messages.ts"
import type { Edit, Input, Reason, StoredChange, Value } from "./messages.ts"
import { decideEdit, recordOf } from "./model.ts"
import type { Copy, Model } from "./model.ts"
import type { Op, Seen } from "./run.ts"
import { byBytes, same } from "./values.ts"

const damaged = damages.filter((kind): kind is Exclude<Damage, "none"> => kind !== "none")

const cases = [
  "answer saved",
  "answer forgotten",
  ...reasons.map((reason) => `refused ${reason}` as const),
  ...faults.map((fault) => `fault ${fault}` as const),
  "fault batch_open on load",
  "fault batch_open on decide",
  "fault batch_open on preview",
  "fault no_batch on stored",
  "fault no_batch on dropped",
  "fault wrong_head on stored",
  "fault wrong_head on dropped",
  "head of an older group",

  "resend below the floor",
  "resend at the floor",
  "resend above the floor",
  "resend of a saved edit",
  "resend of a refused edit",
  "resend with other changes and the same digest",
  "resend in the same group",
  "resend that raises the floor",
  "reused number with a floor that would erase answers",
  "new edit that raises the floor",
  "oldest open number above the edit's number",
  "number with a gap before it",
  "number lower than one already settled",
  "largest number",
  "same number and digest from two clients",
  "20 clients or more",

  "group of 0",
  "group of 1",
  "group of 20 or more",
  "group with only refusals and repeats",
  "refusal held back with an entry",
  "stored",
  "dropped forget",
  "dropped unavailable",
  "dropped too_large",
  "repeated answer in a dropped group",

  "create",
  "create with no fields",
  "set",
  "set a field that nobody wrote",
  "set a field that was set to nothing",
  "set to nothing",
  "set to the same value",
  "set one field twice in an edit",
  "delete",
  "create and delete in one edit",
  "refused after a good change",
  "value flag",
  "value whole",
  "value text",
  "value bytes",
  "empty text",
  "empty bytes",
  "ids that JavaScript sorts in another order",

  "object at the limit",
  "object 1 above the limit",
  "entry at the limit",
  "entry 1 above the limit",
  "delete of an object at the limit",

  "load of 0",
  "load of 2 or more",
  "load with a number below the floor",
  "load with a number settled as refused",
  "load with a number settled as saved",
  "load with a bad entry after a good one",
  ...damaged.map((kind) => `load damaged: ${kind}` as const),

  "preview",
  "preview after a preview",
  "preview with an edit that is already saved",
  "preview with an edit that has no effect",
  "load that ends a preview",
  "decide that ends a preview",

  "new core",
  "new core with an open group that was stored",
  "new core with an open group that was lost",
  "new core after a drop that was stored",
  "new core after a drop that was lost",
  "new core loaded in parts",
] as const
export type Case = (typeof cases)[number]

export const notReachable: ReadonlyMap<Case, string> = new Map([
  ["refused canvas_full", "it needs 2^53 - 1 entries"],
])

export class Coverage {
  readonly counts = new Map<Case, number>(cases.map((name) => [name, 0]))
  edits = 0
  inputs = 0
  #previewed = false
  #dropped = false
  #lastHead = 0

  startSequence(): void {
    this.#previewed = false
    this.#dropped = false
    this.#lastHead = 0
  }

  missing(): Case[] {
    return cases.filter((name) => this.counts.get(name) === 0 && !notReachable.has(name))
  }

  #saw(name: Case, when = true): void {
    if (when) this.counts.set(name, (this.counts.get(name) ?? 0) + 1)
  }

  restarted(op: Extract<Op, { tag: "restart" }>, hadOpen: boolean, hadForgotten: boolean): void {
    this.#saw("new core")
    this.#saw("new core loaded in parts", op.chunk > 0)
    if (hadOpen) {
      this.#saw(
        op.landed
          ? "new core with an open group that was stored"
          : "new core with an open group that was lost",
      )
    } else if (hadForgotten && this.#dropped) {
      this.#saw(
        op.landed ? "new core after a drop that was stored" : "new core after a drop that was lost",
      )
    }
    this.startSequence()
  }

  watch = (model: Model, op: Op, input: Input, step: () => Seen): Seen => {
    const before = model.state()
    const seen = step()
    this.inputs += 1
    const { fault, answers, toStore } = seen.output
    if (fault !== null) {
      this.#saw(`fault ${fault}`)
      this.#sawFault(op, input, fault, before.confirmed)
      return seen
    }
    for (const answer of answers) {
      if (answer.tag === "refused") this.#saw(`refused ${answer.reason}`)
      else this.#saw(`answer ${answer.tag}`)
    }

    if (input.tag === "decide") {
      const { length } = input.edits
      this.edits += length
      this.#saw("group of 0", length === 0)
      this.#saw("group of 1", length === 1)
      this.#saw("group of 20 or more", length >= 20)
      this.#saw("group with only refusals and repeats", length > 0 && toStore.length === 0)
      this.#saw("refusal held back with an entry", toStore.length > 0 && toStore.length < length)
      this.#saw("decide that ends a preview", this.#previewed)
      this.#sawEdits(before.confirmed, input.edits)
      this.#saw("20 clients or more", seen.decided.clients.length >= 20)
      this.#saw("ids that JavaScript sorts in another order", sortsDifferently(seen))
    }
    if (input.tag === "stored") this.#saw("stored")
    if (input.tag === "dropped") {
      this.#saw(`dropped ${input.answer}`)
      this.#saw(
        "repeated answer in a dropped group",
        answers.some((answer) => answer.tag !== "refused" || answer.reason !== input.answer),
      )
    }
    if (input.tag === "load") {
      this.#saw("load of 0", input.entries.length === 0)
      this.#saw("load of 2 or more", input.entries.length >= 2)
      this.#saw("load that ends a preview", this.#previewed)
      if (op.tag === "load" && op.damage === "above_object_limit") {
        const above = input.entries.some((entry) =>
          entry.changes.some((change) => change.tag === "set" && isHuge(change.value)),
        )
        this.#saw("load damaged: above_object_limit", above)
      }
    }
    if (input.tag === "preview") {
      this.#saw("preview")
      this.#saw("preview after a preview", this.#previewed)
      let copy = before.confirmed
      for (const edit of input.edits) {
        const settled = recordOf(before.confirmed, edit.client).settled.get(edit.number)
        this.#saw(
          "preview with an edit that is already saved",
          settled?.answer.tag === "saved" && same(settled.digest, edit.digest),
        )
        const decided = decideEdit(copy, edit)
        this.#saw("preview with an edit that has no effect", !decided.entry)
        copy = decided.copy
      }
    }
    this.#previewed = input.tag === "preview"
    this.#dropped = input.tag === "dropped" && input.answer === "forget"
    if (input.tag === "stored" || input.tag === "dropped") this.#lastHead = input.head
    return seen
  }

  #sawFault(op: Op, input: Input, fault: string, copy: Copy): void {
    if (fault === "batch_open") {
      this.#saw("fault batch_open on load", input.tag === "load")
      this.#saw("fault batch_open on decide", input.tag === "decide")
      this.#saw("fault batch_open on preview", input.tag === "preview")
      return
    }
    if (fault === "no_batch") {
      this.#saw("fault no_batch on stored", input.tag === "stored")
      this.#saw("fault no_batch on dropped", input.tag === "dropped")
      return
    }
    if (input.tag === "stored" || input.tag === "dropped") {
      this.#saw(`fault wrong_head on ${input.tag}`)
      this.#saw("head of an older group", input.head === this.#lastHead)
      return
    }
    if (op.tag !== "load" || input.tag !== "load") return
    this.#saw("load with a bad entry after a good one", input.entries.length >= 2)
    if (op.damage !== "none") {
      this.#saw(`load damaged: ${op.damage}`)
      return
    }
    for (const { client, number } of input.entries) {
      const record = recordOf(copy, client)
      const settled = record.settled.get(number)
      this.#saw("load with a number below the floor", number < record.floor)
      this.#saw("load with a number settled as refused", settled?.answer.tag === "refused")
      this.#saw("load with a number settled as saved", settled?.answer.tag === "saved")
    }
  }

  #sawEdits(start: Copy, edits: readonly Edit[]): void {
    let copy = start
    const inGroup = new Map<string, Edit>()
    for (const edit of edits) {
      const { client, number, oldestOpen } = edit
      const record = recordOf(copy, client)
      const settled = record.settled.get(number)
      const numbers = [...record.settled.keys()]
      const decided = decideEdit(copy, edit)
      const floorAfter = recordOf(decided.copy, client).floor
      const key = `${number} ${client}`
      const twin = inGroup.get(key)

      this.#saw("oldest open number above the edit's number", oldestOpen > number)
      this.#saw("largest number", number === lastNumber)
      this.#saw("resend below the floor", number < record.floor)
      if (settled && same(settled.digest, edit.digest)) {
        this.#saw("resend at the floor", number === record.floor)
        this.#saw("resend above the floor", number > record.floor)
        this.#saw("resend of a saved edit", settled.answer.tag === "saved")
        this.#saw("resend of a refused edit", settled.answer.tag === "refused")
        this.#saw("resend that raises the floor", floorAfter > record.floor)
        this.#saw("resend in the same group", twin !== undefined)
        this.#saw(
          "resend with other changes and the same digest",
          twin !== undefined && !same(twin.changes, edit.changes),
        )
      } else if (settled) {
        this.#saw(
          "reused number with a floor that would erase answers",
          numbers.some((other) => other < Math.min(oldestOpen, number)),
        )
      } else if (number >= record.floor) {
        this.#saw("new edit that raises the floor", floorAfter > record.floor)
        this.#saw("number with a gap before it", number > Math.max(0, ...numbers) + 1)
        this.#saw(
          "number lower than one already settled",
          numbers.some((other) => other > number),
        )
        this.#sawNew(copy, edit, decided.entry?.changes ?? null, refusalOf(decided.answer))
      }
      for (const [other, { settled: theirs }] of copy.clients) {
        const shared = theirs.get(number)
        this.#saw(
          "same number and digest from two clients",
          other !== client && shared !== undefined && same(shared.digest, edit.digest),
        )
      }
      inGroup.set(key, edit)
      copy = decided.copy
    }
  }

  #sawNew(
    copy: Copy,
    edit: Edit,
    stored: readonly StoredChange[] | null,
    refused: Reason | null,
  ): void {
    if (refused === "edit_too_large" || refused === "object_too_large") {
      this.#sawAbove(copy, edit, refused)
    }
    if (!stored) {
      const goodStart =
        edit.changes.length > 1 &&
        decideEdit(copy, { ...edit, changes: edit.changes.slice(0, 1) }).entry !== undefined
      this.#saw("refused after a good change", goodStart && refused !== "edit_too_large")
      return
    }
    this.#saw("entry at the limit", entrySize(stored) === entryLimit)
    const setBefore = new Set<string>()
    const created = new Set<string>()
    for (const change of stored) {
      if (change.tag === "created") {
        created.add(change.id)
        this.#saw("create")
        this.#saw("create with no fields", change.fields.length === 0)
        this.#saw(
          "object at the limit",
          objectSize(change.id, change.type, change.fields) === objectLimit,
        )
        for (const { value } of change.fields) this.#sawValue(value)
      } else if (change.tag === "set") {
        const field = `${change.id}\n${change.name}`
        this.#saw("set")
        this.#saw("set a field that nobody wrote", change.replacedWriter === null)
        this.#saw(
          "set a field that was set to nothing",
          change.replacedWriter !== null && change.replaced.tag === "nothing",
        )
        this.#saw("set to nothing", change.value.tag === "nothing")
        this.#saw("set to the same value", same(change.value, change.replaced))
        this.#saw("set one field twice in an edit", setBefore.has(field))
        this.#sawValue(change.value)
        setBefore.add(field)
      } else {
        const { id, type, fields } = change.object
        this.#saw("delete")
        this.#saw("create and delete in one edit", created.has(id))
        this.#saw("delete of an object at the limit", objectSize(id, type, fields) === objectLimit)
      }
    }
  }

  #sawAbove(copy: Copy, edit: Edit, refused: "edit_too_large" | "object_too_large"): void {
    const last = edit.changes.at(-1)
    if (last?.tag !== "create") return
    const field = last.fields.find(({ value }) => value.tag === "text" && value.value !== "")
    if (field?.value.tag !== "text") return
    const shorter = { ...field, value: { tag: "text", value: field.value.value.slice(1) } } as const
    const fields = last.fields.map((other) => (other === field ? shorter : other))
    const smaller = { ...edit, changes: [...edit.changes.slice(0, -1), { ...last, fields }] }
    const fits = decideEdit(copy, smaller).entry !== undefined
    this.#saw(
      refused === "edit_too_large" ? "entry 1 above the limit" : "object 1 above the limit",
      fits,
    )
  }

  #sawValue(value: Value): void {
    if (value.tag === "nothing") return
    this.#saw(`value ${value.tag}`)
    this.#saw("empty text", value.tag === "text" && value.value === "")
    this.#saw("empty bytes", value.tag === "bytes" && value.value.length === 0)
  }
}

function refusalOf(answer: ReturnType<typeof decideEdit>["answer"]): Reason | null {
  return answer.tag === "refused" ? answer.reason : null
}

function isHuge(value: Value): boolean {
  return value.tag === "text" && value.value.length >= objectLimit
}

function sortsDifferently(seen: Seen): boolean {
  const ids = seen.decided.objects.map((object) => object.id)
  return !same([...ids].sort(), [...ids].sort(byBytes))
}
