import {
  applyChanges,
  emptyDocument,
  entrySize,
  plainEntry,
  requestOf,
  viewObjects,
} from "./document.ts";
import type { Document } from "./document.ts";
import {
  decodeCoreInput,
  decodeEntry,
  DropReason,
  encodeCoreOutput,
  encodeEntry,
  Fault,
  lastNumber,
  maxSize,
  RefusalReason,
  StateCopy,
} from "./messages.ts";
import type {
  Answer,
  CoreInput,
  CoreOutputKind,
  Entry,
  Proposal,
  Read,
  SettledNumber,
  View,
} from "./messages.ts";
import type { Core } from "./core.ts";
import { cutPages, partsOf, viewOfPart } from "./pages.ts";
import type { Part } from "./pages.ts";
import { hasUnknownKind, hasUnknownOutsideEdits, hasUnknownPart } from "./unknown.ts";
import { byBytes, same } from "./values.ts";

type Settled = Pick<SettledNumber, "digest" | "outcome">;

interface Client {
  readonly floor: number;
  readonly settled: ReadonlyMap<number, Settled>;
}

export interface Copy {
  readonly head: number;
  readonly document: Document;
  readonly clients: ReadonlyMap<string, Client>;
}

interface Group {
  readonly proposals: ReadonlyArray<Proposal>;
  readonly answers: ReadonlyArray<Answer>;
  readonly entries: ReadonlyArray<Uint8Array>;
}

export interface State {
  readonly decided: Copy;
  readonly confirmed: Copy;
  readonly shown: Copy;
  readonly open: Group | null;
  /** The page that may be read next, and all pages of that reading. */
  readonly nextPage: {
    readonly copy: StateCopy;
    readonly page: number;
    readonly pages: ReadonlyArray<ReadonlyArray<Part>>;
  } | null;
}

export interface Step {
  readonly state: State;
  readonly output: CoreOutputKind;
}

const settledOn = (copy: Copy): State => ({
  decided: copy,
  confirmed: copy,
  shown: copy,
  open: null,
  nextPage: null,
});

export const newState: State = settledOn({ head: 0, document: emptyDocument, clients: new Map() });

const done: CoreOutputKind = { case: "done", value: {} };

const release = (answers: ReadonlyArray<Answer>): CoreOutputKind =>
  answers.length === 0 ? done : { case: "released", value: { answers } };

export const step = (state: State, input: CoreInput | null): Step => {
  if (input?.kind.case === "read" && !hasUnknownOutsideEdits(input)) {
    return readPage(state, input.kind.value);
  }

  const next =
    input && !hasUnknownOutsideEdits(input)
      ? change(state, input)
      : { state, output: { case: "fault", value: Fault.unreadable } as const };

  return { state: { ...next.state, nextPage: null }, output: next.output };
};

const change = (state: State, { kind: input }: CoreInput): Step => {
  const { open, confirmed, decided } = state;
  const fault = (value: Fault): Step => ({ state, output: { case: "fault", value } });

  switch (input.case) {
    case "load": {
      if (open) {
        return fault(Fault.batchOpen);
      }

      if (input.value.after !== confirmed.head) {
        return fault(Fault.wrongPosition);
      }

      const { copy, left } = applyFitting(confirmed, input.value.entries);

      return left.length === 0 ? { state: settledOn(copy), output: done } : fault(Fault.badEntry);
    }

    case "decide": {
      if (open) {
        return fault(Fault.batchOpen);
      }

      const { proposals } = input.value;
      const { copy, answers, entries } = decideAll(decided, proposals);

      if (entries.length === 0) {
        return { state: settledOn(copy), output: release(answers) };
      }

      return {
        state: {
          decided: copy,
          confirmed,
          shown: confirmed,
          open: { proposals, answers, entries },
          nextPage: null,
        },
        output: { case: "toStore", value: { expectedHead: confirmed.head, entries } },
      };
    }

    case "stored": {
      if (!open) {
        return fault(Fault.noBatch);
      }

      if (input.value.head !== decided.head) {
        return fault(Fault.wrongHead);
      }

      const toSend = { after: confirmed.head, entries: open.entries };

      return {
        state: settledOn(decided),
        output: { case: "released", value: { answers: open.answers, toSend } },
      };
    }

    case "dropped": {
      const refusal = dropRefusal(input.value.reason);

      if (refusal === "unreadable") {
        return fault(Fault.unreadable);
      }

      if (!open) {
        return fault(Fault.noBatch);
      }

      if (input.value.head !== decided.head) {
        return fault(Fault.wrongHead);
      }

      if (refusal === null) {
        return { state: settledOn(confirmed), output: done };
      }

      const { copy, answers } = decideAll(confirmed, open.proposals, refusal);

      return { state: settledOn(copy), output: release(answers) };
    }

    case "preview": {
      if (open) {
        return fault(Fault.batchOpen);
      }

      const shown = decideAll(confirmed, input.value.proposals).copy;

      return { state: { ...state, shown }, output: done };
    }

    case "read":
    case "unknown":
      return fault(Fault.unreadable);
  }
};

const dropRefusal = (reason: DropReason): RefusalReason | "unreadable" | null => {
  if (reason === DropReason.forget) {
    return null;
  }

  if (reason === DropReason.unavailable) {
    return RefusalReason.unavailable;
  }

  return reason === DropReason.tooLarge ? RefusalReason.tooLarge : "unreadable";
};

const decideAll = (before: Copy, proposals: ReadonlyArray<Proposal>, refuseNew?: RefusalReason) => {
  let copy = before;
  const answers: Array<Answer> = [];
  const entries: Array<Uint8Array> = [];

  for (const proposal of proposals) {
    const decided = decideEdit(copy, proposal, refuseNew);
    copy = decided.copy;
    answers.push(decided.answer);

    if (decided.entry) {
      entries.push(bytesOf(encodeEntry(decided.entry)));
    }
  }

  return { copy, answers, entries };
};

export interface Decided {
  readonly copy: Copy;
  readonly answer: Answer;
  readonly entry?: Entry;
}

export const decideEdit = (
  before: Copy,
  { author, oldestOpenEdit, edit }: Proposal,
  refuseNew?: RefusalReason,
): Decided => {
  const { clientId, number, digest, changes } = edit;

  const answer = (outcome: Answer["outcome"]): Answer => ({
    clientId,
    editNumber: number,
    outcome,
  });

  const known = clientOf(before, clientId);

  if (number < known.floor) {
    return { copy: before, answer: answer({ case: "forgotten", value: {} }) };
  }

  const first = known.settled.get(number);

  if (first && !same(first.digest, digest)) {
    const reason = RefusalReason.numberReused;

    return { copy: before, answer: answer({ case: "refused", value: { reason } }) };
  }

  const raised = raiseFloor(known, Math.min(oldestOpenEdit, number));
  const copy = withClient(before, clientId, raised);

  if (first) {
    return { copy, answer: answer(first.outcome) };
  }

  const refuse = (reason: RefusalReason): Decided => {
    const outcome = { case: "refused", value: { reason } } as const;

    return {
      copy: settle(copy, clientId, number, { digest, outcome }),
      answer: answer(outcome),
    };
  };

  if (refuseNew !== undefined) {
    return refuse(refuseNew);
  }

  if (changes.length === 0) {
    return refuse(RefusalReason.noChanges);
  }

  if (hasUnknownPart(edit)) {
    return refuse(RefusalReason.unknownKind);
  }

  if (copy.head === lastNumber) {
    return refuse(RefusalReason.canvasFull);
  }

  const result = applyChanges(copy.document, changes, author.id);

  if (result.tag === "refused") {
    return refuse(result.reason);
  }

  if (entrySize(result.stored) > maxSize.entry) {
    return refuse(RefusalReason.editTooLarge);
  }

  const position = copy.head + 1;
  const outcome = { case: "saved", value: { position } } as const;
  const saved = { ...copy, head: position, document: result.document };

  return {
    copy: settle(saved, clientId, number, { digest, outcome }),
    answer: answer(outcome),
    entry: {
      format: 1,
      author: { id: author.id },
      clientId,
      editNumber: number,
      digest,
      changes: result.stored,
    },
  };
};

/** Applies entries as long as they fit. What is left starts with the first bad one. */
export const applyFitting = (before: Copy, entries: ReadonlyArray<Uint8Array>) => {
  let copy = before;

  for (const [at, bytes] of entries.entries()) {
    const entry = decodeEntry(bytes);
    const next = entry.ok ? applyEntry(copy, entry.value) : null;

    if (!next) {
      return { copy, left: entries.slice(at) };
    }

    copy = next;
  }

  return { copy, left: [] };
};

const applyEntry = (copy: Copy, received: Entry): Copy | null => {
  if (received.format !== 1 || hasUnknownKind(received)) {
    return null;
  }

  const { clientId, editNumber, digest, author, changes } = plainEntry(received);
  const client = clientOf(copy, clientId);

  if (changes.length === 0) {
    return null;
  }

  if (editNumber < client.floor || client.settled.has(editNumber)) {
    return null;
  }

  const result = applyChanges(copy.document, changes.map(requestOf), author.id);

  if (result.tag === "refused" || !same(result.stored, changes)) {
    return null;
  }

  if (entrySize(changes) > maxSize.entry) {
    return null;
  }

  const position = copy.head + 1;
  const next = { ...copy, head: position, document: result.document };
  const outcome = { case: "saved", value: { position } } as const;

  return settle(next, clientId, editNumber, { digest, outcome });
};

export const clientOf = (copy: Copy, clientId: string): Client =>
  copy.clients.get(clientId) ?? { floor: 1, settled: new Map() };

const raiseFloor = (client: Client, oldestOpen: number): Client => {
  const floor = Math.max(client.floor, oldestOpen);

  return { floor, settled: new Map([...client.settled].filter(([number]) => number >= floor)) };
};

const settle = (copy: Copy, clientId: string, number: number, settled: Settled): Copy => {
  const client = clientOf(copy, clientId);

  return withClient(copy, clientId, {
    ...client,
    settled: new Map(client.settled).set(number, settled),
  });
};

const withClient = (copy: Copy, clientId: string, client: Client): Copy => ({
  ...copy,
  clients: new Map(copy.clients).set(clientId, client),
});

const pageSize = 4096;

const pagesOf = (copy: Copy, isShown: boolean): ReadonlyArray<ReadonlyArray<Part>> => {
  const view = viewCopy(copy);

  return cutPages(partsOf(isShown ? { ...view, deletedIds: [], clients: [] } : view), pageSize);
};

const readPage = (state: State, { copy, page }: Read): Step => {
  const fault = (value: Fault): Step => ({
    state: { ...state, nextPage: null },
    output: { case: "fault", value },
  });

  const wanted = {
    [StateCopy.confirmed]: state.confirmed,
    [StateCopy.decided]: state.decided,
    [StateCopy.shown]: state.shown,
  }[copy];

  if (!wanted) {
    return fault(Fault.unreadable);
  }

  const { nextPage } = state;
  const isNext = nextPage?.copy === copy && nextPage.page === page;

  if (page !== 0 && !isNext) {
    return fault(Fault.readInterrupted);
  }

  const isShown = copy === StateCopy.shown;
  const pages = page === 0 || !nextPage ? pagesOf(wanted, isShown) : nextPage.pages;
  const more = page + 1 < pages.length;
  const { objects, deletedIds, clients } = viewOfPart(pages[page] ?? []);

  return {
    state: { ...state, nextPage: more ? { copy, page: page + 1, pages } : null },
    output: isShown
      ? { case: "shown", value: { objects, more } }
      : { case: "view", value: { head: wanted.head, objects, deletedIds, clients, more } },
  };
};

const viewCopy = (copy: Copy): Pick<View, "objects" | "deletedIds" | "clients"> => ({
  objects: viewObjects(copy.document),
  deletedIds: [...copy.document.deleted].toSorted(byBytes),
  clients: [...copy.clients]
    .toSorted(([a], [b]) => byBytes(a, b))
    .map(([clientId, { floor, settled }]) => ({
      clientId,
      floor,
      settled: [...settled]
        .toSorted(([a], [b]) => a - b)
        .map(([number, { digest, outcome }]) => ({ number, digest, outcome })),
    })),
});

export interface Model extends Core {
  readonly state: () => State;
}

export const openModel = (): Model => {
  let state = newState;

  return {
    step: (bytes) => {
      const input = decodeCoreInput(bytes);
      const result = step(state, input.ok ? input.value : null);
      state = result.state;

      return bytesOf(encodeCoreOutput({ kind: result.output }));
    },
    state: () => state,
  };
};

const bytesOf = (encoded: ReturnType<typeof encodeEntry>): Uint8Array => {
  if (encoded.ok) {
    return encoded.bytes;
  }

  throw new Error(
    `the schema refuses an output: ${encoded.refusal.reason} ${encoded.refusal.field}`,
  );
};
