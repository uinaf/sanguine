import { historyOf, reviewState, startRun, type LiveCanvas } from "@sanguine.build/client/inside";
import type { Journal } from "@sanguine.build/journal";
import { decodeEntry } from "@sanguine.build/proto/v1";
import { Drawing, Stroke } from "../page/stroke.ts";

export async function inverse(
  journal: Pick<Journal, "read">,
  writer: string,
  history: string,
  position: number,
) {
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
    return { id: change.value.objectId, ink: "", history, position, writer };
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
    };
  }

  return;
}

export async function undoGesture(
  page: LiveCanvas<typeof Drawing>,
  gesture: NonNullable<Awaited<ReturnType<typeof inverse>>>,
  beforeSave?: () => Promise<void>,
) {
  const { id, ink, history, writer, position } = gesture;

  const current = () =>
    historyOf(page).now === history &&
    historyOf(page).shown === history &&
    page.you()?.agent?.personId === writer &&
    reviewState(page).target?.(id)?.revision === position;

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

    await beforeSave?.();
    const answer = await run.canvas.edit(Stroke.update(stroke, { ink }));
    saved = answer.status === "saved";

    return saved ? "saved" : answer.status === "refused" ? answer.code : answer.status;
  } finally {
    await run.end(saved ? "finished" : "stopped");
  }
}
