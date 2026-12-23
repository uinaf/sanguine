import type {
  Core,
  CopyView,
  DropAnswer,
  Edit,
  Entry,
  Input,
  Output,
  StoredObject,
} from "./messages.ts"
import { damage } from "./damage.ts"
import type { Damage } from "./damage.ts"

export type Op =
  | { readonly tag: "decide"; readonly edits: readonly Edit[] }
  | { readonly tag: "preview"; readonly edits: readonly Edit[] }
  | { readonly tag: "stored"; readonly headOff: number }
  | { readonly tag: "dropped"; readonly headOff: number; readonly answer: DropAnswer }
  | { readonly tag: "load"; readonly edits: readonly Edit[]; readonly damage: Damage }
  | { readonly tag: "restart"; readonly landed: boolean; readonly chunk: number }

export type Work = { readonly fresh: boolean; readonly inputs: readonly Input[] }

export type Seen = {
  readonly output: Output
  readonly decided: CopyView
  readonly confirmed: CopyView
  readonly shown: readonly StoredObject[]
}

export class Run<C extends Core> {
  readonly #open: () => C
  core: C
  log: readonly Entry[] = []
  open: readonly Entry[] = []
  forgotten: readonly Entry[] = []

  constructor(open: () => C) {
    this.#open = open
    this.core = open()
  }

  plan(op: Op): Work {
    switch (op.tag) {
      case "decide":
      case "preview":
        return { fresh: false, inputs: [op] }
      case "stored":
        return { fresh: false, inputs: [{ tag: "stored", head: this.#head() + op.headOff }] }
      case "dropped":
        return {
          fresh: false,
          inputs: [{ tag: "dropped", head: this.#head() + op.headOff, answer: op.answer }],
        }
      case "load":
        return {
          fresh: false,
          inputs: [{ tag: "load", entries: damage(this.#elsewhere(op.edits), op.damage) }],
        }
      case "restart": {
        const landed = this.open.length > 0 ? this.open : this.forgotten
        const log = op.landed ? [...this.log, ...landed] : this.log
        return { fresh: true, inputs: chunks(log, op.chunk) }
      }
    }
  }

  restart(): void {
    this.core = this.#open()
    this.log = []
    this.open = []
    this.forgotten = []
  }

  send(input: Input): Output {
    const output = this.core.step(input)
    if (output.fault !== null) return output
    if (input.tag === "load") this.log = [...this.log, ...input.entries]
    if (input.tag === "stored") this.log = [...this.log, ...output.toSend]
    if (input.tag !== "preview") {
      this.forgotten = input.tag === "dropped" && input.answer === "forget" ? this.open : []
      this.open = output.toStore
    }
    return output
  }

  look(output: Output): Seen {
    return {
      output,
      decided: this.core.view("decided"),
      confirmed: this.core.view("confirmed"),
      shown: this.core.shown(),
    }
  }

  #head(): number {
    return this.log.length + this.open.length
  }

  #elsewhere(edits: readonly Edit[]): readonly Entry[] {
    const other = this.#open()
    other.step({ tag: "load", entries: this.log })
    return other.step({ tag: "decide", edits }).toStore
  }
}

function chunks(log: readonly Entry[], size: number): Input[] {
  if (size === 0) return [{ tag: "load", entries: log }]
  const loads: Input[] = []
  for (let at = 0; at < log.length; at += size) {
    loads.push({ tag: "load", entries: log.slice(at, at + size) })
  }
  return loads
}
