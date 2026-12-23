import { applyChanges, emptyDocument, entrySize, requestOf, viewObjects } from "./document.ts"
import type { Document } from "./document.ts"
import { entryLimit, lastPosition } from "./limits.ts"
import type {
  Answer,
  Core,
  CopyView,
  Edit,
  Entry,
  Fault,
  Input,
  Output,
  Reason,
  StoredObject,
} from "./messages.ts"
import { byBytes, same } from "./values.ts"

type Settled = { readonly digest: Uint8Array; readonly answer: Answer }
type ClientRecord = { readonly floor: number; readonly settled: ReadonlyMap<number, Settled> }

export type Copy = {
  readonly head: number
  readonly document: Document
  readonly clients: ReadonlyMap<string, ClientRecord>
}

type Group = {
  readonly edits: readonly Edit[]
  readonly answers: readonly Answer[]
  readonly entries: readonly Entry[]
}

export type State = {
  readonly decided: Copy
  readonly confirmed: Copy
  readonly shown: Copy
  readonly open: Group | null
}

const emptyCopy: Copy = { head: 0, document: emptyDocument, clients: new Map() }
export const newState: State = settledOn(emptyCopy)

const quiet: Output = { toStore: [], answers: [], toSend: [], fault: null }

export type Step = { readonly state: State; readonly output: Output }

export function step(state: State, input: Input): Step {
  const { open, confirmed, decided } = state
  switch (input.tag) {
    case "load": {
      if (open) return fault(state, "batch_open")
      const loaded = applyEntries(confirmed, input.entries)
      if (loaded.tag === "fault") return fault(state, loaded.fault)
      return { state: settledOn(loaded.copy), output: quiet }
    }
    case "decide": {
      if (open) return fault(state, "batch_open")
      const group = decideAll(decided, input.edits)
      if (group.entries.length === 0) {
        return { state: settledOn(group.copy), output: { ...quiet, answers: group.answers } }
      }
      return {
        state: {
          decided: group.copy,
          confirmed,
          shown: confirmed,
          open: { edits: input.edits, answers: group.answers, entries: group.entries },
        },
        output: { ...quiet, toStore: group.entries },
      }
    }
    case "stored": {
      if (!open) return fault(state, "no_batch")
      if (input.head !== decided.head) return fault(state, "wrong_head")
      return {
        state: settledOn(decided),
        output: { ...quiet, answers: open.answers, toSend: open.entries },
      }
    }
    case "dropped": {
      if (!open) return fault(state, "no_batch")
      if (input.head !== decided.head) return fault(state, "wrong_head")
      if (input.answer === "forget") return { state: settledOn(confirmed), output: quiet }
      const group = decideAll(confirmed, open.edits, input.answer)
      return { state: settledOn(group.copy), output: { ...quiet, answers: group.answers } }
    }
    case "preview": {
      if (open) return fault(state, "batch_open")
      return { state: { ...state, shown: decideAll(confirmed, input.edits).copy }, output: quiet }
    }
  }
}

function settledOn(copy: Copy): State {
  return { decided: copy, confirmed: copy, shown: copy, open: null }
}

function fault(state: State, reason: Fault): Step {
  return { state, output: { ...quiet, fault: reason } }
}

type DecidedAll = {
  readonly copy: Copy
  readonly answers: readonly Answer[]
  readonly entries: readonly Entry[]
}

function decideAll(before: Copy, edits: readonly Edit[], refuseNew?: Reason): DecidedAll {
  let copy = before
  const answers: Answer[] = []
  const entries: Entry[] = []
  for (const edit of edits) {
    const decided = decideEdit(copy, edit, refuseNew)
    copy = decided.copy
    answers.push(decided.answer)
    if (decided.entry) entries.push(decided.entry)
  }
  return { copy, answers, entries }
}

type Decided = { readonly copy: Copy; readonly answer: Answer; readonly entry?: Entry }

export function decideEdit(before: Copy, edit: Edit, refuseNew?: Reason): Decided {
  const { client, number, digest, author } = edit
  const refusal = (reason: Reason): Answer => ({ tag: "refused", client, number, reason })

  const known = recordOf(before, client)
  if (number < known.floor) return { copy: before, answer: { tag: "forgotten", client, number } }

  const first = known.settled.get(number)
  if (first && !same(first.digest, digest)) {
    return { copy: before, answer: refusal("number_reused") }
  }

  const record = raiseFloor(known, Math.min(edit.oldestOpen, number))
  const copy = withRecord(before, client, record)
  if (first) return { copy, answer: first.answer }

  const refuse = (reason: Reason): Decided => {
    const answer = refusal(reason)
    return { copy: settle(copy, client, number, { digest, answer }), answer }
  }
  if (refuseNew) return refuse(refuseNew)
  if (edit.changes.length === 0) return refuse("no_changes")
  if (copy.head === lastPosition) return refuse("canvas_full")

  const result = applyChanges(copy.document, edit.changes, author, "check_sizes")
  if (result.tag === "refused") return refuse(result.reason)
  if (entrySize(result.stored) > entryLimit) return refuse("edit_too_large")

  const position = copy.head + 1
  const answer: Answer = { tag: "saved", client, number, position }
  const saved = { ...copy, head: position, document: result.document }
  return {
    copy: settle(saved, client, number, { digest, answer }),
    answer,
    entry: { position, author, client, number, digest, changes: result.stored },
  }
}

type Loaded =
  | { readonly tag: "loaded"; readonly copy: Copy }
  | { readonly tag: "fault"; readonly fault: Fault }

function applyEntries(before: Copy, entries: readonly Entry[]): Loaded {
  let copy = before
  for (const entry of entries) {
    if (entry.position !== copy.head + 1) return { tag: "fault", fault: "wrong_position" }
    const next = applyEntry(copy, entry)
    if (!next) return { tag: "fault", fault: "bad_entry" }
    copy = next
  }
  return { tag: "loaded", copy }
}

function applyEntry(copy: Copy, entry: Entry): Copy | null {
  const { client, number, digest, position } = entry
  const record = recordOf(copy, client)
  if (entry.changes.length === 0) return null
  if (number < record.floor || record.settled.has(number)) return null

  const result = applyChanges(copy.document, entry.changes.map(requestOf), entry.author, "any_size")
  if (result.tag === "refused" || !same(result.stored, entry.changes)) return null

  const next = withRecord({ ...copy, head: position, document: result.document }, client, record)
  const answer: Answer = { tag: "saved", client, number, position }
  return settle(next, client, number, { digest, answer })
}

export function recordOf(copy: Copy, client: string): ClientRecord {
  return copy.clients.get(client) ?? { floor: 1, settled: new Map() }
}

function raiseFloor(record: ClientRecord, oldestOpen: number): ClientRecord {
  const floor = Math.max(record.floor, oldestOpen)
  const settled = new Map([...record.settled].filter(([number]) => number >= floor))
  return { floor, settled }
}

function settle(copy: Copy, client: string, number: number, settled: Settled): Copy {
  const record = recordOf(copy, client)
  return withRecord(copy, client, {
    ...record,
    settled: new Map(record.settled).set(number, settled),
  })
}

function withRecord(copy: Copy, client: string, record: ClientRecord): Copy {
  return { ...copy, clients: new Map(copy.clients).set(client, record) }
}

export function viewCopy(copy: Copy): CopyView {
  return {
    head: copy.head,
    objects: viewObjects(copy.document),
    deleted: [...copy.document.deleted].sort(byBytes),
    clients: [...copy.clients]
      .sort(([a], [b]) => byBytes(a, b))
      .map(([client, { floor, settled }]) => ({
        client,
        floor,
        settled: [...settled]
          .sort(([a], [b]) => a - b)
          .map(([number, { digest, answer }]) => ({ number, digest, answer })),
      })),
  }
}

export function viewShown(state: State): StoredObject[] {
  return viewObjects(state.shown.document)
}

export interface Model extends Core {
  state(): State
}

export function openModel(): Model {
  let state = newState
  return {
    step(input) {
      const result = step(state, input)
      state = result.state
      return result.output
    },
    view: (copy) => viewCopy(state[copy]),
    shown: () => viewShown(state),
    state: () => state,
  }
}
