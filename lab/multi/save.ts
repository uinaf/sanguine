import { personOf } from "@sanguine.build/client";
import type { SaveState, Unsaved } from "@sanguine.build/client/inside";
import type { ClosedTabs } from "@sanguine.build/client/page";
import type { Sender } from "@sanguine.build/proto/v1";

const reasons: Record<NonNullable<SaveState["why"]>, string> = {
  offline: "Offline",
  loading: "Loading drawing…",
  cannot_load: "Cannot load the drawing. Retrying…",
  paused: "Paused",
  page_too_old: "This page needs an update",
  too_many_people: "Room full. Retrying…",
  no_pass: "Waiting for access…",
  no_access: "Access denied",
  view_only: "View only",
  too_many_unsaved: "Too many unsaved changes",
  too_fast: "Waiting for the room to catch up…",
  server_quiet: "Waiting for the server…",
  read_only: "Read only",
  storage_full: "Server storage full",
  needs_snapshot: "Waiting for a canvas snapshot…",
  device_full: "Device storage full",
  device_blocked: "Waiting for another tab…",
};

type Reading = {
  you: Sender | null;
  checked: string | undefined;
  tabs: Pick<ClosedTabs, "areUnreadable" | "areHidden">;
  history: { now: string; shown: string };
  state: SaveState;
  unresolved: ReadonlyArray<Pick<Unsaved, "message" | "next">>;
  untracked: string | undefined;
  pending: number;
  confirmed: boolean;
};

export function joining(why: SaveState["why"]) {
  return why === "offline" || why === "too_many_people" ? reasons[why] : "Connecting…";
}

export function saveNotice(reading: Reading) {
  const { you, tabs, history, state, unresolved, untracked, pending, confirmed } = reading;
  const problems: Array<string> = [];
  const reason = state.why && reasons[state.why];

  if (!you) {
    return { status: reason ?? "Checking edits…", problem: "" };
  }

  const owner = personOf(you);

  if (state.hasUnreadable || tabs.areUnreadable?.(owner)) {
    problems.push("A closed tab has changes that this page cannot read. They stay on this device.");
  }

  if (tabs.areHidden?.()) {
    problems.push("Cannot check closed tabs on this device.");
  }

  if (state.isOlder || history.now !== history.shown) {
    problems.push("Showing an older drawing.");
  }

  if (untracked !== undefined) {
    problems.push(untracked);
  }

  for (const edit of unresolved) {
    problems.push(`${edit.message} ${edit.next}`);
  }

  const saving = pending > 0 || state.waiting > 0 || state.state !== "saved";

  if (saving && (problems.length || state.why)) {
    problems.push(state.state === "on_this_device" ? "Changes waiting on this device." : "Saving…");
  }

  const status =
    reason ??
    (problems.length
      ? "Check unsaved edits"
      : reading.checked !== owner
        ? "Checking edits…"
        : saving
          ? "Saving…"
          : confirmed
            ? "Saved"
            : "Connected");

  return { status, problem: problems.join(" ") };
}
