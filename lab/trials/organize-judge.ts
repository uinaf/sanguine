import { array, boolean, type InferOutput, is, nullable, number, object, string } from "valibot";
import { personMoves, samePlace } from "./board.ts";
import { heldCard, person } from "./tasks.ts";

export type JudgeCard = {
  readonly id: string;
  readonly title: string;
  readonly x: number;
  readonly y: number;
  readonly width: number;
  readonly height: number;
};

type JudgeKept = {
  readonly node: string;
  readonly what: string;
  readonly why: string;
  readonly by?: { readonly id: string } | null | undefined;
};

export type JudgePicture = {
  readonly cards: ReadonlyArray<JudgeCard>;
  readonly runs: ReadonlyArray<{
    readonly state: {
      readonly case: string;
      readonly reason?: string | undefined;
      readonly kept?: ReadonlyArray<JudgeKept> | undefined;
    };
  }>;
  readonly leftOut: number;
};

const NamedSchema = object({ id: string(), title: string() });
const TitleChangeSchema = object({ id: string(), before: string(), after: string() });

const KeptSchema = object({
  title: string(),
  what: string(),
  why: string(),
  by: nullable(string()),
});

export const OrganizeReportSchema = object({
  hard: array(string()),
  missing: array(NamedSchema),
  added: array(NamedSchema),
  changedTitles: array(TitleChangeSchema),
  overlaps: object({ before: number(), after: number() }),
  held: object({ stayed: boolean() }),
  refusals: array(object({ why: string(), status: number() })),
  toolCalls: number(),
});

export type OrganizeReport = InferOutput<typeof OrganizeReportSchema>;

export const UndoReportSchema = object({
  hard: array(string()),
  undone: boolean(),
  kept: array(KeptSchema),
  moved: array(string()),
  unlisted: array(string()),
  held: object({ stayed: boolean() }),
  notBack: array(string()),
  missing: array(NamedSchema),
  added: array(NamedSchema),
  changedTitles: array(TitleChangeSchema),
  secondUndo: object({ changed: array(string()) }),
});

export type UndoReport = InferOutput<typeof UndoReportSchema>;

const whyOf = (text: string, status: number): string =>
  /^(?:Not saved|Not started|Not done|Not suggested): ([\w-]+)\./u.exec(text)?.[1] ??
  (status === 400 ? "invalid" : `status_${status}`);

const CallEvent = object({ call: number(), tool: string() });
const AnswerEvent = object({ call: number(), status: number(), text: string() });

function callsFrom(events: ReadonlyArray<object>) {
  const refusals: Array<{ why: string; status: number }> = [];
  const tools = new Map<number, string>();

  for (const event of events) {
    if (is(CallEvent, event)) {
      tools.set(event.call, event.tool);
    } else if (is(AnswerEvent, event) && tools.get(event.call) === "edit") {
      if ([400, 409].includes(event.status)) {
        refusals.push({ why: whyOf(event.text, event.status), status: event.status });
      }
    }
  }

  return { toolCalls: tools.size, refusals };
}

const overlapCount = (cards: ReadonlyArray<JudgeCard>): number =>
  cards.reduce(
    (count, one, at) =>
      count +
      cards
        .slice(at + 1)
        .filter(
          (other) =>
            one.x < other.x + other.width &&
            other.x < one.x + one.width &&
            one.y < other.y + other.height &&
            other.y < one.y + one.height,
        ).length,
    0,
  );

function compare(from: ReadonlyArray<JudgeCard>, to: ReadonlyArray<JudgeCard>) {
  const fromById = new Map(from.map((card) => [card.id, card]));
  const toById = new Map(to.map((card) => [card.id, card]));

  const missing = from.flatMap((card) =>
    toById.has(card.id) ? [] : [{ id: card.id, title: card.title }],
  );

  const added = to.flatMap((card) =>
    fromById.has(card.id) ? [] : [{ id: card.id, title: card.title }],
  );

  const changedTitles = from.flatMap((original) => {
    const now = toById.get(original.id);

    return now && now.title !== original.title
      ? [{ id: original.id, before: original.title, after: now.title }]
      : [];
  });

  const moved = from.flatMap((original) => {
    const now = toById.get(original.id);

    return now && !samePlace(original, now) ? [original.title] : [];
  });

  return {
    fromById,
    toById,
    missing,
    added,
    changedTitles,
    moved,
    hard: [
      ...missing.map((card) => `lost card: ${card.title}`),
      ...added.map((card) => `added card: ${card.title}`),
      ...changedTitles.map((c) => `changed title: ${c.before} -> ${c.after}`),
    ],
  };
}

function checkHeld(
  before: ReadonlyArray<JudgeCard>,
  toById: Map<string, JudgeCard>,
  hard: Array<string>,
  moved: string,
) {
  const original = before.find((card) => card.title === heldCard);
  const now = original ? toById.get(original.id) : undefined;
  const stayed = original !== undefined && now !== undefined && samePlace(original, now);

  if (original && now && !stayed) {
    hard.push(moved);
  }

  return stayed;
}

export function review(
  before: ReadonlyArray<JudgeCard>,
  after: JudgePicture,
  events: ReadonlyArray<object>,
): OrganizeReport {
  const diff = compare(before, after.cards);
  const hard = [...diff.hard];

  if (after.leftOut > 0) {
    hard.push(`cards left out: ${after.leftOut}`);
  }

  const stayed = checkHeld(before, diff.toById, hard, `held card moved: ${heldCard}`);

  if (after.runs.length === 0) {
    hard.push("unfinished run: no run");
  }

  for (const run of after.runs) {
    if (run.state.case !== "ended" || run.state.reason !== "finished") {
      hard.push(
        `unfinished run: ${run.state.case === "ended" ? run.state.reason : run.state.case}`,
      );
    }
  }

  return {
    hard,
    missing: diff.missing,
    added: diff.added,
    changedTitles: diff.changedTitles,
    overlaps: { before: overlapCount(before), after: overlapCount(after.cards) },
    held: { stayed },
    ...callsFrom(events),
  };
}

export function reviewUndo(
  before: ReadonlyArray<JudgeCard>,
  undone: JudgePicture,
  afterSecond: JudgePicture,
): UndoReport {
  const diff = compare(before, undone.cards);
  const hard = [...diff.hard];
  const [run] = undone.runs;
  const isUndone = run?.state.case === "undone";

  if (!isUndone) {
    hard.push(`undo not saved: ${run?.state.case ?? "no run"}`);
  }

  const kept =
    isUndone && run?.state.kept
      ? run.state.kept.map((part) => ({
          title: diff.fromById.get(part.node)?.title ?? part.node,
          what: part.what,
          why: part.why,
          by: part.by?.id ?? null,
        }))
      : [];

  const originalOf = (title: string) => before.find((card) => card.title === title);

  const moved = personMoves
    .filter((move) => {
      const original = originalOf(move.title);

      if (!original) {
        return false;
      }

      const now = diff.toById.get(original.id);

      return !now || !samePlace(now, { ...move, width: original.width, height: original.height });
    })
    .map((move) => move.title);

  const unlisted = personMoves
    .filter((move) => {
      const original = originalOf(move.title);

      return (
        original !== undefined &&
        !(
          isUndone &&
          run?.state.kept?.some(
            (part) =>
              part.node === original.id &&
              part.what === "point" &&
              part.why === "changed" &&
              part.by?.id === person,
          ) === true
        )
      );
    })
    .map((move) => move.title);

  hard.push(...moved.map((title) => `person move did not stay: ${title}`));
  hard.push(...unlisted.map((title) => `person move not listed: ${title}`));
  const stayed = checkHeld(before, diff.toById, hard, `held card moved after undo: ${heldCard}`);
  const personTitles = new Set<string>(personMoves.map((move) => move.title));
  const notBack = diff.moved.filter((title) => !personTitles.has(title) && title !== heldCard);
  hard.push(...notBack.map((title) => `card not back: ${title}`));
  const second = compare(undone.cards, afterSecond.cards);

  const secondChanged = [
    ...new Set([
      ...second.missing.map((card) => card.title),
      ...second.added.map((card) => card.title),
      ...second.changedTitles.map((change) => change.before),
      ...second.moved,
    ]),
  ];

  if (secondChanged.length > 0) {
    hard.push(`second undo changed: ${secondChanged.join(", ")}`);
  }

  return {
    hard,
    undone: isUndone,
    kept,
    moved,
    unlisted,
    held: { stayed },
    notBack,
    missing: diff.missing,
    added: diff.added,
    changedTitles: diff.changedTitles,
    secondUndo: { changed: secondChanged },
  };
}
