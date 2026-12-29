import { historyOf, reviewState, startRun, type LiveCanvas } from "@sanguine.build/client/inside";
import type { Journal } from "@sanguine.build/journal";
import { decodeEntry } from "@sanguine.build/proto/v1";
import { objectIn } from "../../packages/client/src/ledger.ts";
import { Drawing, Stroke } from "../page/stroke.ts";
import { maxUndoBytes, maxUndoEntries } from "./limits.ts";
import { undoWriter } from "./mark.ts";

type History = Pick<Journal, "read">;

export async function unwound(
  journal: History,
  {
    id,
    history,
    position,
    writer,
  }: { id: string; history: string; position: number; writer: string },
  revision: number,
) {
  if (revision <= position) {
    return false;
  }

  if (revision - position > maxUndoEntries) {
    return "limit";
  }

  const prior: Array<string> = [];
  let after = position;
  let last = position;
  let bytes = 0;

  while (after < revision) {
    const page = await journal.read({ canvas: Drawing.name, log: "", history }, after);

    if (page.tag !== "entries" || !page.entries.length || page.head < revision) {
      throw new Error("Missing undo history");
    }

    for (const row of page.entries) {
      if (after === revision) {
        break;
      }

      bytes += row.entry.byteLength;

      if (bytes > maxUndoBytes) {
        return "limit";
      }

      const entry = decodeEntry(row.entry);

      if (!entry.ok || row.position !== after + 1) {
        throw new Error("Unreadable undo history");
      }

      after = row.position;
      const { writers, kind } = entry.value;

      if (
        kind.case === "unknown" ||
        (kind.case === "undo" &&
          kind.value.objects.some((item) => item.objectId === id && item.back.length))
      ) {
        return false;
      }

      if (kind.case !== "edit") {
        continue;
      }

      const change = kind.value.changes.find((item) => objectIn(item) === id)?.kind;

      if (!change) {
        continue;
      }

      const by = writers[0];

      if (
        !by ||
        kind.value.changes.length !== 1 ||
        change.case !== "fieldSet" ||
        change.value.field.name !== "ink" ||
        change.value.replaced.kind.case !== "text" ||
        change.value.field.value.kind.case !== "text"
      ) {
        return false;
      }

      last = after;

      if (!by.agent && by.id === writer) {
        prior.push(change.value.replaced.kind.value);
      } else if (
        by.id !== undoWriter ||
        by.agent?.personId !== writer ||
        prior.pop() !== change.value.field.value.kind.value
      ) {
        return false;
      }
    }
  }

  return last === revision && !prior.length;
}

export async function inverse(journal: History, writer: string, history: string, position: number) {
  if (!Number.isSafeInteger(position) || position < 1) {
    return;
  }

  const page = await journal.read({ canvas: Drawing.name, log: "", history }, position - 1);
  const row = page.tag === "entries" && page.entries[0];

  if (!row || row.position !== position) {
    return;
  }

  const entry = decodeEntry(row.entry);

  if (!entry.ok) {
    throw new Error("Unreadable gesture");
  }

  const { writers, kind } = entry.value;
  const author = writers[0];

  if (
    !author ||
    author.id !== writer ||
    author.agent ||
    kind.case !== "edit" ||
    kind.value.changes.length !== 1
  ) {
    return;
  }

  const change = kind.value.changes[0]?.kind;

  if (change?.case === "created" && change.value.type === Stroke.name) {
    return { id: change.value.objectId, ink: "", history, position, writer, journal };
  }

  if (
    change?.case === "fieldSet" &&
    change.value.field.name === "ink" &&
    change.value.replaced.kind.case === "text"
  ) {
    return {
      id: change.value.objectId,
      ink: change.value.replaced.kind.value,
      history,
      position,
      writer,
      journal,
    };
  }

  return;
}

export async function undoGesture(
  page: LiveCanvas<typeof Drawing>,
  gesture: NonNullable<Awaited<ReturnType<typeof inverse>>>,
  beforeSave?: () => Promise<void | "hidden" | "denied">,
) {
  const { id, ink, history, writer, position } = gesture;
  const revision = reviewState(page).target?.(id)?.revision;

  if (revision === undefined) {
    return "changed";
  }

  if (revision !== position) {
    const check = await unwound(gesture.journal, gesture, revision);

    if (check !== true) {
      return check === "limit" ? "limit" : "changed";
    }
  }

  const current = () =>
    historyOf(page).now === history &&
    historyOf(page).shown === history &&
    page.you()?.agent?.personId === writer &&
    reviewState(page).target?.(id)?.revision === revision;

  if (!current()) {
    return "changed";
  }

  const run = await startRun(page, { name: "Undo stroke", plannedObjects: 1 });
  let saved = false;

  try {
    const [stroke] = run.canvas.list(Stroke, (item) => item.id === id);

    if (!stroke || !current() || run.history !== history) {
      return "changed";
    }

    const refusal = await beforeSave?.();

    if (refusal) {
      return refusal;
    }

    const answer = await run.canvas.edit(Stroke.update(stroke, { ink }));
    saved = answer.status === "saved";

    return saved ? "saved" : answer.status === "refused" ? answer.code : answer.status;
  } finally {
    await run.end(saved ? "finished" : "stopped");
  }
}
