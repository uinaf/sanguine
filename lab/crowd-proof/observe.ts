import { createHash } from "node:crypto";

import {
  decodeClientMessage,
  decodeServerMessage,
  type Edit,
  encodeEditContent,
  RefusalReason,
} from "@sanguine.build/proto/v1";

import type { Evidence, Observation, Slot } from "./evidence.ts";
import { effects, fitsOldestOpenEdit, storedFloors, type Sent } from "./effects.ts";
import { editId, type Findings, reopen } from "./reopen.ts";

type SDK = Extract<Observation, { kind: "sdk" }>;

type Attempt = {
  id: string;
  digest: string;
  client: string;
  number: number;
  seq: number;
  floor: number;
  edit: Edit;
  oldestOpenEdit: number;
  connection: string;
};

type OrderOption = { key: string; seq: number };

type OrderFrame = {
  options: Array<OrderOption>;
  next: number;
  chosen?: OrderOption | undefined;
  previous?: number | undefined;
};

type Call = {
  slot: Slot;
  attempts: Array<Attempt>;
  sdk: Array<SDK>;
  saved: Set<number>;
  refused: boolean;
  receipt?: number;
  delivered?: number;
  refusalReceipt?: number;
};

const intentOf = (r: { caller: string; intent: string }) => JSON.stringify([r.caller, r.intent]);

const address = (connection: string, client: string, number: number) =>
  JSON.stringify([connection, client, number]);

export function intentOfEdit({
  run,
  changes,
  request,
}: Pick<Edit, "run" | "changes" | "request">): string | undefined {
  if (request || !changes.length) {
    return undefined;
  }

  const list = [];

  for (const { kind } of changes) {
    if (kind.case === "setPoint") {
      const { objectId, from, point } = kind.value;
      list.push(["point", objectId, from.parentId, point.x, point.y]);
    } else if (kind.case === "create") {
      const { type, place, point, fields } = kind.value;
      list.push([
        "create",
        type,
        place.parentId,
        Buffer.from(place.order).toString("hex"),
        point.x,
        point.y,
        fields,
      ]);
    } else {
      return undefined;
    }
  }

  return JSON.stringify([run, list]);
}

function checkConnectionOrder(
  candidates: ReadonlyMap<number, ReadonlyMap<number, Attempt>>,
  { gap, broken }: Findings,
): void {
  if (!candidates.size) {
    return;
  }

  const entries = Array.from(candidates.keys())
    .sort((a, b) => a - b)
    .map((position) => ({
      position,
      attempts: Array.from(candidates.get(position)?.values() ?? []),
    }));

  const keyOf = (attempt: Attempt) => JSON.stringify([attempt.connection, attempt.client]);

  const grouped = new Map<string, Array<{ position: number; seqs: Array<number> }>>();

  for (const { position, attempts } of entries) {
    const perKey = new Map<string, Array<number>>();

    for (const attempt of attempts) {
      const key = keyOf(attempt);
      const list = perKey.get(key) ?? [];
      list.push(attempt.seq);
      perKey.set(key, list);
    }

    for (const [key, seqs] of perKey) {
      const list = grouped.get(key) ?? [];
      list.push({ position, seqs });
      grouped.set(key, list);
    }
  }

  let invalidAt: number | undefined;

  for (const list of grouped.values()) {
    let suffixMin = Infinity;

    for (let i = list.length - 1; i >= 0; i -= 1) {
      const row = list[i];

      if (!row) {
        continue;
      }

      let max = -Infinity;
      let min = Infinity;

      for (const seq of row.seqs) {
        max = Math.max(max, seq);
        min = Math.min(min, seq);
      }

      if (suffixMin !== Infinity && max >= suffixMin) {
        if (invalidAt === undefined || row.position < invalidAt) {
          invalidAt = row.position;
        }
      }

      suffixMin = Math.min(suffixMin, min);
    }
  }

  if (invalidAt === undefined) {
    return;
  }

  const fixed = new Map<string, Array<{ position: number; seq: number }>>();

  const multi: Array<{
    position: number;
    options: Array<{ key: string; seq: number }>;
  }> = [];

  let fixedConflict = false;

  for (const { position, attempts } of entries) {
    const attempt = attempts[0];

    if (!attempt) {
      continue;
    }

    if (attempts.length === 1) {
      const key = keyOf(attempt);
      const list = fixed.get(key) ?? [];
      const last = list.at(-1);

      if (last && last.seq >= attempt.seq) {
        fixedConflict = true;
      }

      list.push({ position, seq: attempt.seq });
      fixed.set(key, list);
    } else {
      multi.push({
        position,
        options: attempts.map((item) => ({ key: keyOf(item), seq: item.seq })),
      });
    }
  }

  if (fixedConflict) {
    broken(`connection reordered edit at ${invalidAt}`);

    return;
  }

  const bounds = new Map<
    string,
    { positions: Array<number>; prefix: Array<number>; suffix: Array<number> }
  >();

  for (const [key, list] of fixed) {
    const positions = list.map((row) => row.position);
    const prefix: Array<number> = [];
    const suffix: Array<number> = new Array<number>(list.length);
    let max = -Infinity;
    let min = Infinity;

    for (const [i, row] of list.entries()) {
      max = Math.max(max, row.seq);
      prefix.push(max);
      const fromEnd = list[list.length - 1 - i];

      if (fromEnd) {
        min = Math.min(min, fromEnd.seq);
        suffix[list.length - 1 - i] = min;
      }
    }

    bounds.set(key, { positions, prefix, suffix });
  }

  const viable: Array<Array<OrderOption>> = [];

  for (const row of multi) {
    const options = row.options.filter(({ key, seq }) => {
      const bound = bounds.get(key);

      if (!bound) {
        return true;
      }

      let low = 0;
      let high = bound.positions.length;

      while (low < high) {
        const middle = (low + high) >> 1;
        const position = bound.positions[middle];

        if (position !== undefined && position < row.position) {
          low = middle + 1;
        } else {
          high = middle;
        }
      }

      if (low > 0) {
        const lower = bound.prefix[low - 1];

        if (lower !== undefined && seq <= lower) {
          return false;
        }
      }

      if (low < bound.positions.length) {
        const upper = bound.suffix[low];

        if (upper !== undefined && seq >= upper) {
          return false;
        }
      }

      return true;
    });

    if (!options.length) {
      broken(`connection reordered edit at ${invalidAt}`);

      return;
    }

    viable.push(options);
  }

  const parent = viable.map((_, index) => index);

  const find = (index: number): number => {
    let root = index;

    while (true) {
      const next = parent[root];

      if (next === undefined || next === root) {
        break;
      }

      root = next;
    }

    let current = index;

    while (current !== root) {
      const next = parent[current];

      if (next === undefined) {
        break;
      }

      parent[current] = root;
      current = next;
    }

    return root;
  };

  const owners = new Map<string, number>();

  viable.forEach((options, index) => {
    for (const option of options) {
      const prior = owners.get(option.key);

      if (prior === undefined) {
        owners.set(option.key, index);
        continue;
      }

      const left = find(index);
      const right = find(prior);

      if (left !== right) {
        parent[left] = right;
      }
    }
  });

  const components = new Map<number, Array<Array<OrderOption>>>();

  viable.forEach((options, index) => {
    const root = find(index);
    const list = components.get(root) ?? [];
    list.push(options);
    components.set(root, list);
  });

  const searchLimit = 100_000;
  let steps = 0;
  let valid = true;
  let aborted = false;

  for (const component of components.values()) {
    if (aborted) {
      break;
    }

    const lastSeq = new Map<string, number>();

    const choose = (options: Array<OrderOption>): Array<OrderOption> => {
      const best = new Map<string, OrderOption>();

      for (const option of options) {
        const last = lastSeq.get(option.key);

        if (last !== undefined && last >= option.seq) {
          continue;
        }

        const prior = best.get(option.key);

        if (!prior || option.seq < prior.seq) {
          best.set(option.key, option);
        }
      }

      return Array.from(best.values()).sort((a, b) => a.seq - b.seq);
    };

    const undo = (frame: OrderFrame) => {
      if (!frame.chosen) {
        return;
      }

      const prior = frame.previous;

      if (prior === undefined) {
        lastSeq.delete(frame.chosen.key);
      } else {
        lastSeq.set(frame.chosen.key, prior);
      }
    };

    const first = choose(component[0] ?? []);
    let reached = false;

    if (first.length) {
      const stack: Array<OrderFrame> = [{ options: first, next: 0 }];

      while (stack.length) {
        const frame = stack.at(-1);

        if (!frame) {
          break;
        }

        if (frame.next >= frame.options.length) {
          stack.pop();

          const parentFrame = stack.at(-1);

          if (parentFrame) {
            undo(parentFrame);
            parentFrame.chosen = undefined;
          }

          continue;
        }

        const option = frame.options[frame.next];
        frame.next += 1;

        if (!option) {
          continue;
        }

        steps += 1;

        if (steps > searchLimit) {
          aborted = true;
          break;
        }

        const prior = lastSeq.get(option.key);
        frame.chosen = option;
        frame.previous = prior;
        lastSeq.set(option.key, option.seq);

        if (stack.length === component.length) {
          reached = true;
          break;
        }

        const nextOptions = choose(component[stack.length] ?? []);

        if (!nextOptions.length) {
          undo(frame);
          frame.chosen = undefined;
          continue;
        }

        stack.push({ options: nextOptions, next: 0 });
      }
    }

    if (aborted) {
      break;
    }

    if (!reached) {
      valid = false;
      break;
    }
  }

  if (valid || aborted) {
    gap(`ambiguous connection order: ${invalidAt}`);
  } else {
    broken(`connection reordered edit at ${invalidAt}`);
  }
}

export function observe(capture: Evidence, findings: Findings) {
  const { gap, broken } = findings;
  const journal = reopen(capture, findings);
  const edits = new Map<number, Sent>();
  const ids = new Map<string, Call>();
  const plans = new Map<string, Call | null>();
  const retries = new Map<Call, Call>();
  const calls: Array<Call> = [];

  for (const slot of capture.schedule) {
    const call: Call = { slot, attempts: [], sdk: [], saved: new Set(), refused: false };
    const key = intentOf(slot);

    if ((slot.group === "agent") !== (slot.personId !== undefined)) {
      gap(`wrong caller group: ${slot.id}`);
    }

    if (slot.invokedUs !== undefined && slot.invokedUs < slot.dueUs) {
      gap(`early invocation: ${slot.id}`);
    }

    if (ids.has(slot.id)) {
      gap(`duplicate slot: ${slot.id}`);
    }

    const prior = slot.retryOf === undefined ? undefined : ids.get(slot.retryOf);

    if (prior && intentOf(prior.slot) === key && !retries.has(prior)) {
      retries.set(prior, call);
    } else if (plans.has(key)) {
      gap(`ambiguous intent: ${slot.id}`);
      plans.set(key, null);
    } else {
      plans.set(key, call);
    }

    ids.set(slot.id, call);
    calls.push(call);
  }

  if (calls.length !== capture.scheduled) {
    gap("incomplete schedule");
  }

  const sent = new Map<string, Call | null>();
  const unanswered = new Map<string, number>();

  const answers = new Map<
    number,
    { call: Call; connection: string; bytes: string; saved: boolean; refused: boolean }
  >();

  const closed = new Set<string>();
  const owners = new Map<string, Set<Call>>();
  const events = capture.events.toSorted((a, b) => a.seq - b.seq);

  if (events.length !== capture.sealed) {
    gap("open or incomplete event capture");
  }

  let seq = 0;
  let time = 0;
  let floor = capture.after;
  const received = new Set<number>();
  const connections = new Map<string, string>();

  const ordered =
    events.every((event, i) => event.seq === i + 1 && event.atUs >= (events[i - 1]?.atUs ?? 0)) &&
    events.length === capture.sealed;

  for (const e of events) {
    seq += 1;

    if (e.seq !== seq || e.atUs < time) {
      gap(`event order at ${e.seq}`);
    }

    time = e.atUs;

    if (e.kind === "apply") {
      journal.apply(e);
      floor = Math.max(floor, e.position);
      continue;
    }

    if (e.kind === "sdk") {
      const call = ids.get(e.slot);

      if (!call || call.slot.invokedUs === undefined || e.atUs < call.slot.invokedUs) {
        gap(`unmatched SDK event ${e.seq}`);
      }

      call?.sdk.push(e);
      const next = call && retries.get(call);

      if (
        call &&
        next &&
        plans.get(intentOf(call.slot)) === call &&
        (e.outcome === "local" || e.outcome === "refused") &&
        e.atUs <= next.slot.dueUs
      ) {
        plans.set(intentOf(call.slot), next);
      }

      continue;
    }

    if (e.kind === "disconnect") {
      if (!e.planned) {
        gap(`unexpected disconnect: ${e.connection}`);
      }

      closed.add(e.connection);
      continue;
    }

    if (closed.has(e.connection)) {
      gap(`retired connection at ${e.seq}`);
      continue;
    }

    if (e.kind === "send") {
      const decoded = decodeClientMessage(Buffer.from(e.bytes, "hex"));
      const kind = decoded.ok ? decoded.value.kind : undefined;
      const intent = kind?.case === "edit" ? intentOfEdit(kind.value) : undefined;
      const call = intent && plans.get(intentOf({ caller: e.caller, intent }));

      if (kind?.case !== "edit" || !call) {
        gap(`unbound attempt ${e.seq}`);
        continue;
      }

      const edit = kind.value;
      const path = JSON.stringify([e.caller, call.slot.path]);

      if (connections.has(e.connection) && connections.get(e.connection) !== path) {
        gap(`connection changed owner: ${e.seq}`);
      }

      connections.set(e.connection, path);
      const content = encodeEditContent(edit);
      const digest = Buffer.from(edit.digest).toString("hex");

      if (
        !content.ok ||
        createHash("sha256").update(content.bytes).digest("hex") !== digest ||
        edit.madeIn !== capture.history ||
        edit.madeAt < capture.after
      ) {
        gap(`invalid edit at ${e.seq}`);
        continue;
      }

      const id = editId(edit.madeAt, Buffer.from(edit.random).toString("hex"));
      const key = address(e.connection, edit.clientId, edit.number);
      unanswered.set(key, (unanswered.get(key) ?? 0) + 1);

      if (call.slot.invokedUs === undefined || e.atUs < call.slot.invokedUs) {
        gap(`unmatched invocation: ${call.slot.id}`);
      }

      if (sent.has(key) && sent.get(key) !== call) {
        gap(`ambiguous number at ${e.seq}`);
        sent.set(key, null);
      } else {
        sent.set(key, call);
      }

      const group = owners.get(id) ?? new Set<Call>();
      group.add(call);
      owners.set(id, group);

      if (decoded.ok) {
        call.attempts.push({
          id,
          digest,
          client: edit.clientId,
          number: edit.number,
          seq: e.seq,
          floor,
          edit,
          oldestOpenEdit: decoded.value.oldestOpenEdit,
          connection: e.connection,
        });
      }

      continue;
    }

    if (e.kind === "receipt" || e.kind === "return") {
      const answer = answers.get(e.answer);

      if (
        !answer ||
        answer.connection !== e.connection ||
        answer.bytes !== e.bytes ||
        (e.kind === "return") !== (answer.call.slot.path === "inside")
      ) {
        gap(`unmatched receipt ${e.seq}`);
      } else {
        if (received.has(e.answer)) {
          gap(`duplicate receipt: ${e.seq}`);
        }

        received.add(e.answer);

        if (answer.saved) {
          answer.call.receipt ??= e.atUs;
          answer.call.delivered ??= e.seq;
        }

        if (answer.refused) {
          answer.call.refusalReceipt ??= e.seq;
        }
      }

      continue;
    }

    const decoded = decodeServerMessage(Buffer.from(e.bytes, "hex"));
    const kind = decoded.ok ? decoded.value.kind : undefined;

    if (kind?.case !== "answer" && kind?.case !== "refusedHeld") {
      gap(`unreadable answer ${e.seq}`);
      continue;
    }

    const { clientId, editNumber } = kind.value;
    const key = address(e.connection, clientId, editNumber);
    const call = sent.get(key);

    if (!call) {
      gap(`unmatched answer ${e.seq}`);
      continue;
    }

    const outcome = kind.case === "answer" ? kind.value.outcome : undefined;
    const pending = unanswered.get(key) ?? 0;

    if (!pending) {
      gap(`extra answer ${e.seq}`);
    }

    unanswered.set(key, Math.max(0, pending - 1));

    const refused =
      !outcome ||
      (outcome.case === "refused" && outcome.value.reason !== RefusalReason.numberReused);

    if (outcome?.case === "saved") {
      call.saved.add(outcome.value.position);

      if (capture.head !== null && outcome.value.position > capture.head) {
        broken(`saved beyond head: ${call.slot.id}`);
      }

      floor = Math.max(floor, outcome.value.position);
    } else if (!outcome || outcome.case === "refused") {
      if (outcome?.value.reason !== RefusalReason.numberReused) {
        call.refused = true;
      }
    } else {
      gap(`unsupported answer ${e.seq}`);
    }

    answers.set(e.seq, {
      call,
      connection: e.connection,
      bytes: e.bytes,
      saved: outcome?.case === "saved",
      refused,
    });
  }

  const candidates = new Map<number, Map<number, Attempt>>();

  for (const call of calls) {
    const { slot, attempts, sdk, saved } = call;
    const first = attempts[0];

    if (first && attempts.some((a) => a.id !== first.id || a.digest !== first.digest)) {
      gap(`ambiguous edit: ${slot.id}`);
      continue;
    }

    const outcomes = new Set(sdk.map((r) => r.outcome));
    const refused = outcomes.has("refused") || outcomes.has("local");
    const confirmed = saved.size > 0 || outcomes.has("saved");

    if (confirmed && refused) {
      broken(`contradictory results: ${slot.id}`);
    }

    if (saved.size > 1) {
      broken(`different saved positions: ${slot.id}`);
    }

    if (sdk.length > 1) {
      gap(`multiple SDK settlements: ${slot.id}`);
    }

    if (sdk.some((s) => s.outcome === "refused" && (call.refusalReceipt ?? Infinity) > s.seq)) {
      gap(`unwitnessed refusal: ${slot.id}`);
    }

    if (outcomes.has("pending") || outcomes.has("undecided")) {
      gap(`unsettled call: ${slot.id}`);
    }

    if (outcomes.has("refused") && !call.refused) {
      gap(`missing room refusal: ${slot.id}`);
    }

    if (slot.invokedUs !== undefined && !sdk.length) {
      gap(`missing SDK settlement: ${slot.id}`);
    }

    if (slot.retryOf !== undefined) {
      const prior = ids.get(slot.retryOf);
      const earlier = prior?.attempts[0];

      if (
        prior &&
        prior.slot.caller === slot.caller &&
        earlier &&
        first &&
        (earlier.id !== first.id || earlier.digest !== first.digest)
      ) {
        broken(`changed retry edit: ${slot.id}`);
      }

      if (
        !prior ||
        prior.slot.caller !== slot.caller ||
        !prior.sdk.some(
          (r) =>
            (r.outcome === "refused" || r.outcome === "local") &&
            r.atUs <= slot.dueUs &&
            first &&
            r.seq < first.seq,
        )
      ) {
        gap(`unwitnessed resubmission: ${slot.id}`);
      }
    }

    if (!first) {
      if (sdk.length && !outcomes.has("local")) {
        gap(`missing attempt: ${slot.id}`);
      }

      continue;
    }

    if (outcomes.has("local")) {
      gap(`incomplete SDK evidence: ${slot.id}`);
    }

    if (ordered && sdk.some((s) => s.outcome === "saved" && s.seq < first.seq)) {
      broken(`SDK saved before send: ${slot.id}`);
    }

    const group = owners.get(first.id);
    const position = journal.byId.get(first.id);

    if (position === undefined) {
      if (confirmed && journal.complete) {
        broken(`confirmed edit missing: ${slot.id}`);
      }

      continue;
    }

    const stored = journal.positions.get(position);

    if (!stored) {
      continue;
    }

    if (stored.digest !== first.digest) {
      broken(`changed digest: ${slot.id}`);
    }

    if (saved.size && !saved.has(position)) {
      broken(`wrong saved position: ${slot.id}`);
    }

    const matching = attempts.filter(
      (a) => a.client === stored.client && a.number === stored.number,
    );

    const wrote = matching[0];

    if (group && group.size > 1) {
      const later = Array.from(group).find((c) => c.slot.retryOf === slot.id);

      if (
        group.size !== 2 ||
        (!later && !Array.from(group).some((c) => c.slot.id === slot.retryOf))
      ) {
        gap(`ambiguous owner: ${slot.id}`);
        continue;
      }

      if (
        later &&
        !wrote &&
        later.attempts.some((a) => a.client === stored.client && a.number === stored.number)
      ) {
        continue;
      }
    }

    if (!wrote) {
      gap(`unknown storing attempt: ${slot.id}`);
    } else {
      const eligible = matching.filter((a) => a.floor < position);

      if (eligible.length) {
        const stored = candidates.get(position) ?? new Map<number, Attempt>();

        for (const attempt of eligible) {
          stored.set(attempt.seq, attempt);
        }

        candidates.set(position, stored);
      }

      edits.set(position, {
        edit: wrote.edit,
        caller: slot.caller,
        oldestOpenEdit: (eligible[0] ?? wrote).oldestOpenEdit,
        alternatives: eligible.map((a) => a.oldestOpenEdit),
        ...(slot.personId ? { personId: slot.personId } : null),
      });

      if (ordered && wrote.floor >= position) {
        broken(`position ${position} already observed before send: ${slot.id}`);
      }
    }

    if (refused) {
      broken(`refused edit stored: ${slot.id}`);
    }

    if (!journal.applied.get(slot.caller)?.has(position)) {
      gap(`missing application: ${slot.id}`);
    }

    const end = sdk.find((s) => s.outcome === "saved");

    if (
      end &&
      (call.delivered ?? Infinity) > end.seq &&
      (journal.applied.get(slot.caller)?.get(position) ?? Infinity) > end.seq
    ) {
      gap(`no confirmation before settlement: ${slot.id}`);
    }
  }

  const floors = storedFloors(capture, edits);

  for (const [position, attempts] of candidates) {
    const stored = floors.get(position);
    const sent = edits.get(position);

    if (!stored || !sent) {
      continue;
    }

    for (const [seq, attempt] of attempts) {
      if (!fitsOldestOpenEdit(sent.edit, attempt.oldestOpenEdit, stored.floor, stored.saved)) {
        attempts.delete(seq);
      }
    }

    if (!attempts.size) {
      candidates.delete(position);
    }
  }

  if (ordered) {
    checkConnectionOrder(candidates, findings);
  }

  for (const { observer, after } of capture.observers ?? []) {
    const applied = journal.applied.get(observer);

    if (
      after < capture.after ||
      capture.head === null ||
      (applied?.size ?? 0) !== capture.head - after ||
      Array.from(applied?.keys() ?? []).some((p) => p <= after || p > (capture.head ?? 0))
    ) {
      gap(`incomplete observer: ${observer}`);
    }
  }

  for (const position of journal.positions.keys()) {
    if (!edits.has(position)) {
      gap(`unowned entry: ${position}`);
    }
  }

  effects(capture, edits, findings);

  return calls;
}
