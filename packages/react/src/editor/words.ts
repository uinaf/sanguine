import type { DrawingState, OpenDrawing } from "@sanguine.build/client/drawing";
import { decode } from "@sanguine.build/client/editor";

export type Unsaved = ReturnType<OpenDrawing["unsaved"]>[number];

const reasons: Record<NonNullable<DrawingState["why"]>, string> = {
  offline: "No connection.",
  loading: "Loading the newest changes.",
  cannot_load: "This page cannot show the newest changes right now. It tries again by itself.",
  paused: "Some changes wait for a minute.",
  page_too_old: "This page is too old for its server. Load it again.",
  too_many_people: "Too many people are on this drawing. It opens as soon as somebody leaves.",
  no_pass: "This page cannot check who you are right now. It tries again by itself.",
  no_access: "You have no access to this drawing.",
  view_only: "You can only look at this drawing.",
  too_many_unsaved: "Too many changes are not saved yet.",
  too_fast: "You draw faster than the server can save.",
  server_quiet: "The server cannot save right now.",
  read_only: "Nobody can save on this drawing right now.",
  storage_full: "The server has no space left.",
  needs_snapshot: "The server has to save a copy of the drawing first.",
  device_full: "This browser has no space left for your changes.",
  device_blocked: "Another tab of this drawing holds up this browser. Close it, or load it again.",
};

const count = (many: number, one: string, more: string): string =>
  many === 1 ? `1 change ${one}` : `${many} changes ${more}`;

type Now = {
  readonly hasProblem?: boolean;
  readonly now: DrawingState;
  readonly isLoaded: boolean;
  readonly unsaved: ReadonlyArray<Unsaved>;
};

/** What a person has to know about their work. It says "Saved" only when all of it is. */
export function describeState({ now, isLoaded, unsaved, hasProblem }: Now): string {
  const { why, waiting, keeping, isSaved } = now;

  const parts = [
    ...(why === null ? [] : [reasons[why]]),
    ...(isLoaded || (why !== null && why !== "offline") ? [] : ["The drawing is not open yet."]),
    ...(waiting === 0 ? [] : [`${count(waiting, "is", "are")} not saved yet.`]),
    ...(unsaved.length === 0 ? [] : [`${count(unsaved.length, "needs", "need")} your decision.`]),
  ];

  if (unsaved.some((change) => !change.isOnDevice)) {
    parts.push("Keep this page open. Some work is only in this tab.");
  } else if (keeping > 0) {
    parts.push("Saving to this device…");
  } else if (waiting > 0 && why === "offline") {
    parts.push("Kept on this device.");
  }

  if (parts.length > 0) {
    return parts.join(" ");
  }

  if (hasProblem) {
    return "Some changes could not be saved.";
  }

  return isSaved ? "Saved" : "Checking what is saved";
}

export function describeWork({ work }: Unsaved): string {
  if (work.kind !== "changes") {
    return `the ${work.kind} of run ${work.run}`;
  }

  const [first] = work.changes;

  if (work.changes.length !== 1 || first === undefined) {
    return `${work.changes.length} changes`;
  }

  const ink = String(first.fields["ink"] ?? "");

  if (first.kind === "remove" || ink === "") {
    return "an erased stroke";
  }

  const color = decode(ink)?.color;

  return `a ${first.kind === "create" ? "new" : "changed"}${color === undefined ? "" : ` ${color}`} stroke`;
}
