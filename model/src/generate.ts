import { damages } from "./damage.ts"
import { objectSize, valueSize } from "./document.ts"
import { digestLimit, entryLimit, idLimit, lastNumber, objectLimit } from "./limits.ts"
import type { Change, Edit, NewField, StoredObject, Value } from "./messages.ts"
import { openModel, recordOf } from "./model.ts"
import type { Model } from "./model.ts"
import { Random } from "./random.ts"
import { Run } from "./run.ts"
import type { Op } from "./run.ts"
import { textSize } from "./values.ts"

type Kind = "plain" | "crowd" | "large"

const strangeTexts = [
  "Card",
  "é",
  "e\u0301",
  "\uff5e",
  "\u{10000}",
  "\u0000",
  "__proto__",
  "constructor",
  "a\nb",
  " a",
  "x".repeat(idLimit),
  `${"x".repeat(idLimit - 1)}y`,
  "é".repeat(idLimit / 2),
] as const

const commonNumbers = [
  0,
  1,
  -1,
  2,
  3,
  64,
  100,
  127,
  128,
  129,
  255,
  256,
  -128,
  32_767,
  32_768,
  65_535,
  65_536,
  2 ** 31 - 1,
  2 ** 31,
  -(2 ** 31),
  2 ** 32,
  Number.MAX_SAFE_INTEGER,
  Number.MIN_SAFE_INTEGER,
] as const

export function generate(seed: number, steps: number): Op[] {
  const random = new Random(seed)
  const kind = random.weighted({ plain: 82, crowd: 9, large: 9 })
  const world = new World(random, kind)
  const count = kind === "large" ? Math.min(steps, 14) : steps
  return Array.from({ length: count }, () => world.nextOp())
}

type Client = { readonly id: string; readonly sent: Edit[]; next: number; oldest: number }

class World {
  readonly #random: Random
  readonly #kind: Kind
  readonly #run = new Run<Model>(openModel)
  readonly #clients: readonly Client[]
  readonly #authors: readonly [string, ...string[]]
  readonly #ids: string[]
  readonly #names: readonly [string, ...string[]]
  #made = 0
  #justForgot = false

  constructor(random: Random, kind: Kind) {
    this.#random = random
    this.#kind = kind
    const clients = kind === "crowd" ? random.between(20, 45) : random.between(1, 4)
    this.#clients = Array.from({ length: clients }, (_, at) => ({
      id: random.chance(10) ? `${random.pick(strangeTexts).slice(0, 60)}${at}` : `client${at}`,
      sent: [],
      next: 1,
      oldest: 1,
    }))
    this.#authors = ["ann", "bot", random.pick(strangeTexts)]
    this.#ids = ["a", "ab", "b", random.pick(strangeTexts), "\uff5e1", "\u{10000}1"]
    this.#names = ["x", "y", "xy", random.pick(strangeTexts), "\uff5e", "\u{10000}"]
  }

  nextOp(): Op {
    const op = this.#chooseOp()
    this.#justForgot = false
    const work = this.#run.plan(op)
    if (work.fresh) this.#run.restart()
    for (const input of work.inputs) {
      const output = this.#run.send(input)
      this.#justForgot =
        input.tag === "dropped" && input.answer === "forget" && output.fault === null
    }
    return op
  }

  #chooseOp(): Op {
    const random = this.#random
    const isOpen = this.#run.open.length > 0
    if (this.#justForgot && random.chance(50)) return this.#restart()
    const next = isOpen
      ? random.weighted({ stored: 66, dropped: 18, decide: 3, preview: 3, load: 3, restart: 7 })
      : random.weighted({ decide: 60, preview: 15, load: 15, restart: 4, stored: 3, dropped: 3 })
    switch (next) {
      case "decide":
        return { tag: "decide", edits: this.#group() }
      case "preview":
        return { tag: "preview", edits: this.#group() }
      case "stored":
        return { tag: "stored", headOff: this.#headOff() }
      case "dropped":
        return {
          tag: "dropped",
          headOff: this.#headOff(),
          answer: random.pick(["forget", "forget", "unavailable", "too_large"]),
        }
      case "load":
        return {
          tag: "load",
          edits: random.chance(8) ? [] : this.#edits(random.between(1, 3)),
          damage: random.chance(55) ? "none" : random.pick(damages),
        }
      case "restart":
        return this.#restart()
    }
  }

  #restart(): Op {
    const random = this.#random
    return { tag: "restart", landed: random.chance(50), chunk: random.pick([0, 0, 1, 3]) }
  }

  #headOff(): number {
    const random = this.#random
    return random.chance(88) ? 0 : random.pick([-1, -1, 1, -this.#run.open.length])
  }

  #group(): Edit[] {
    const random = this.#random
    if (this.#kind === "large") return this.#edits(random.between(1, 2))
    if (this.#kind === "crowd" && random.chance(40)) return this.#edits(random.between(20, 40))
    return this.#edits(
      random.pick([0, 1, 1, 1, 1, 2, 2, 3, 4, random.between(5, random.chance(10) ? 24 : 8)]),
    )
  }

  #edits(count: number): Edit[] {
    const random = this.#random
    const edits: Edit[] = []
    for (let at = 0; at < count; at += 1) {
      const twin = random.chance(8) ? random.pickFrom(edits) : undefined
      edits.push(twin ?? this.#edit(edits))
    }
    return edits
  }

  #edit(before: readonly Edit[]): Edit {
    const random = this.#random
    const client = random.pickFrom(this.#clients)
    if (!client) throw new Error("a world has at least one client")
    const old = random.chance(30) ? this.#oldEdit(client) : undefined
    const edit = old ?? this.#newEdit(client, before)
    client.sent.push(edit)
    return edit
  }

  #oldEdit(client: Client): Edit | undefined {
    const random = this.#random
    const { floor } = recordOf(this.#run.core.state().decided, client.id)
    const atFloor = client.sent.filter((edit) => edit.number === floor)
    const below = client.sent.filter((edit) => edit.number < floor)
    const from = random.pick([client.sent, client.sent.slice(-4), atFloor, below])
    const first = random.pickFrom(from) ?? random.pickFrom(client.sent)
    if (!first) return undefined
    const oldestOpen = random.chance(50)
      ? first.oldestOpen
      : this.#oldestOpen(client, first.number)
    const again = { ...first, oldestOpen }
    if (random.chance(25)) return { ...again, digest: this.#otherDigest(first.digest) }
    if (random.chance(25)) return { ...again, changes: this.#changes([]) }
    return again
  }

  #newEdit(client: Client, before: readonly Edit[]): Edit {
    const random = this.#random
    const number = this.#number(client)
    return {
      client: client.id,
      number,
      digest: this.#digest(),
      oldestOpen: this.#oldestOpen(client, number),
      author: random.pick(this.#authors),
      changes: this.#kind === "large" ? this.#largeChanges(before) : this.#changes(before),
    }
  }

  #number(client: Client): number {
    const random = this.#random
    if (random.chance(1)) return lastNumber - random.between(0, 1)
    if (random.chance(8)) return random.between(1, client.next)
    if (random.chance(10)) client.next += random.between(1, 5)
    const number = client.next
    client.next += 1
    return number
  }

  #oldestOpen(client: Client, number: number): number {
    const random = this.#random
    const choice = random.weighted({ same: 55, raise: 20, own: 8, above: 5, first: 12 })
    if (choice === "first") return 1
    if (choice === "own") return number
    if (choice === "above") return Math.min(number + random.between(1, 3), lastNumber)
    if (choice === "raise" && number > client.oldest && number < client.next) {
      client.oldest = random.between(client.oldest, number)
    }
    return client.oldest
  }

  #digest(): Uint8Array {
    const random = this.#random
    this.#made += 1
    if (random.chance(20)) return new Uint8Array([1])
    if (random.chance(5)) return new Uint8Array(digestLimit).fill(random.between(0, 1))
    return new Uint8Array([this.#made >>> 8, this.#made & 255])
  }

  #otherDigest(digest: Uint8Array): Uint8Array {
    const changed = new Uint8Array(digest)
    const last = changed.length - 1
    changed[last] = (changed[last] ?? 0) ^ 1
    if (digest.length > 1 && this.#random.chance(30)) return digest.slice(0, -1)
    return changed
  }

  #liveObjects(before: readonly Edit[]): readonly StoredObject[] {
    const live = this.#run.core.view("decided").objects
    const coming = before.flatMap((edit) =>
      edit.changes.flatMap((change) =>
        change.tag === "create" ? [{ id: change.id, type: change.type, fields: [] }] : [],
      ),
    )
    return [...live, ...coming]
  }

  #changes(before: readonly Edit[]): Change[] {
    const random = this.#random
    if (random.chance(4)) return []
    if (random.chance(6)) return this.#story()
    const live = this.#liveObjects(before)
    const count = random.pick([1, 1, 1, 1, 2, 2, 3, random.between(4, 12)])
    const changes: Change[] = []
    for (let at = 0; at < count; at += 1) changes.push(this.#change(live, changes))
    return changes
  }

  #story(): Change[] {
    const id = this.#newId()
    const name = this.#random.pick(this.#names)
    const create: Change = { tag: "create", id, type: "t", fields: [] }
    const set = (): Change => ({ tag: "set", id, name, value: this.#value() })
    const remove: Change = { tag: "delete", id }
    return this.#random.pick<Change[]>([
      [create, set(), set(), remove],
      [create, remove, create],
      [create, set(), set()],
      [create, create],
      [create, remove, set()],
    ])
  }

  #change(live: readonly StoredObject[], earlier: readonly Change[]): Change {
    const random = this.#random
    const created = earlier.flatMap((change) => (change.tag === "create" ? [change.id] : []))
    const kind = random.weighted({ set: 56, create: live.length < 4 ? 50 : 22, delete: 14 })
    if (kind === "create") {
      const id = random.chance(88) ? this.#newId() : this.#target(live, created)
      return { tag: "create", id, type: random.pick(["t", "card", "\u0000"]), fields: this.#fields() }
    }
    const id = this.#target(live, created)
    if (kind === "delete") return { tag: "delete", id }
    const fields = live.find((object) => object.id === id)?.fields ?? []
    const field = random.pickFrom(fields)
    if (field && random.chance(12)) {
      return { tag: "set", id, name: field.name, value: field.value }
    }
    const name = field && random.chance(50) ? field.name : random.pick(this.#names)
    return { tag: "set", id, name, value: this.#value() }
  }

  #target(live: readonly StoredObject[], created: readonly string[]): string {
    const random = this.#random
    const choice = random.weighted({ live: 88, dead: 6, missing: 6 })
    const ids = [...live.map((object) => object.id), ...created]
    if (choice === "live") return random.pickFrom(ids) ?? "missing"
    if (choice === "dead") {
      return random.pickFrom(this.#run.core.view("decided").deleted) ?? "missing"
    }
    return "missing"
  }

  #newId(): string {
    const random = this.#random
    const unused = random.pickFrom(this.#ids)
    if (unused !== undefined && random.chance(70)) {
      this.#ids.splice(this.#ids.indexOf(unused), 1)
      return unused
    }
    this.#made += 1
    return `o${this.#made}`
  }

  #fields(): NewField[] {
    const random = this.#random
    const names = new Set(
      Array.from({ length: random.between(0, 4) }, () => random.pick(this.#names)),
    )
    const fields = [...names].map((name) => ({ name, value: this.#value() }))
    const [first] = fields
    return first && random.chance(6) ? [...fields, { ...first, value: this.#value() }] : fields
  }

  #value(): Value {
    const random = this.#random
    switch (random.weighted({ nothing: 12, flag: 12, whole: 46, text: 18, bytes: 12 })) {
      case "nothing":
        return { tag: "nothing" }
      case "flag":
        return { tag: "flag", value: random.chance(50) }
      case "whole":
        return { tag: "whole", value: this.#whole() }
      case "text":
        return { tag: "text", value: random.pick(["", "", "a", "hello", random.pick(strangeTexts)]) }
      case "bytes":
        return {
          tag: "bytes",
          value: new Uint8Array(random.pick([0, 0, 1, 2, 9])).fill(random.between(0, 255)),
        }
    }
  }

  #whole(): number {
    const random = this.#random
    if (random.chance(65)) return random.pick(commonNumbers)
    if (random.chance(80)) return random.between(-300, 300)
    return random.between(-(2 ** 31), 2 ** 31)
  }

  #largeChanges(before: readonly Edit[]): Change[] {
    const random = this.#random
    const off = random.pick([-1, 0, 0, 1, 1, 1000])
    const live = this.#liveObjects(before)
    const big = live.filter((object) => sizeOf(object) > objectLimit / 2)
    const target = random.pickFrom(big)
    const choice = random.weighted({ create: 30, grow: 25, delete: 20, entry: 20, writes: 8 })
    if (choice === "entry") return this.#fullEntry(off)
    if (choice === "writes" && target) return this.#repeatedWrites(target, random.between(0, 1))
    if (choice === "delete" && target) return [{ tag: "delete", id: target.id }]
    if (choice === "grow") {
      const object = random.pickFrom(live)
      if (object) return [this.#growTo(object, objectLimit + off)]
    }
    return [this.#createOf(objectLimit + off)]
  }

  #createOf(size: number): Change {
    const id = this.#newId()
    const name = this.#random.pick(this.#names)
    const empty = objectSize(id, "t", [{ name, value: { tag: "nothing" } }])
    return { tag: "create", id, type: "t", fields: [{ name, value: this.#filler(size - empty) }] }
  }

  #growTo(object: StoredObject, size: number): Change {
    const name = this.#random.pickFrom(object.fields)?.name ?? "x"
    const others = object.fields.filter((field) => field.name !== name)
    const rest = objectSize(object.id, object.type, [...others, { name, value: { tag: "nothing" } }])
    return { tag: "set", id: object.id, name, value: this.#filler(Math.max(0, size - rest)) }
  }

  #fullEntry(off: number): Change[] {
    const full = Array.from({ length: 3 }, () => this.#createOf(objectLimit))
    const last = this.#createOf(entryLimit + off - 1024 - 3 * objectLimit)
    return [...full, last]
  }

  #repeatedWrites(object: StoredObject, extra: number): Change[] {
    const field = object.fields.find(({ value }) => valueSize(value) > 0)
    if (!field) return [{ tag: "delete", id: object.id }]
    const write: Change = { tag: "set", id: object.id, name: field.name, value: field.value }
    return Array.from({ length: writesThatFit(object.id, field) + extra }, () => write)
  }

  #filler(size: number): Value {
    const random = this.#random
    if (random.chance(20)) return { tag: "bytes", value: new Uint8Array(size).fill(7) }
    if (random.chance(35)) return { tag: "text", value: "é".repeat(size >> 1) + "x".repeat(size & 1) }
    return { tag: "text", value: "x".repeat(size) }
  }
}

export function writesThatFit(id: string, field: NewField): number {
  const cost = 256 + textSize(id) + textSize(field.name) + 2 * valueSize(field.value)
  return Math.floor((entryLimit - 1024) / cost)
}

function sizeOf(object: StoredObject): number {
  return objectSize(object.id, object.type, object.fields)
}
