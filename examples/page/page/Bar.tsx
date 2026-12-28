import {
  useYou,
  useCanvas,
  useLeftOut,
  useNodes,
  useSaveState,
  useUnsaved,
} from "@sanguine.build/react";
import { useRef } from "react";

import { Festival, Banner, firstPage } from "../design.ts";
import { useWatchEdit } from "./problems.tsx";

const states = {
  saved: "Saved",
  saving: "Saving",
  on_this_device: "Kept on this device",
};

const reasons = {
  loading: "Loading the newest changes",
  cannot_load:
    "This page cannot show the canvas right now. A saved change stops it. It tries again by itself.",
  offline: "No connection",
  page_too_old: "This page is too old. Reload it",
  too_many_people: "Too many people are here. This page opens when somebody leaves",
  no_pass: "This page cannot check who you are right now. It tries again",
  no_access: "You no longer have access to this canvas",
  view_only: "You may only look at this canvas",
  paused: "Some changes wait for a minute",
  too_many_unsaved: "Too many changes are not saved yet",
  device_full: "This browser has no room left for your changes",
  device_blocked: "Another tab of this page holds up this browser. Close it, or open it again",
  too_fast: "You write faster than this canvas can save. Your changes wait",
  server_quiet: "This canvas cannot save right now. Your changes wait",
  read_only: "This canvas can only be read right now. Your changes wait",
  storage_full:
    "The server has no space left. Your changes are kept on this device and are saved when there is space",
  needs_snapshot:
    "The server must first save a copy of this canvas. Your changes are kept on this device and are saved after that",
};

const older =
  "You see an older state of this canvas. Newer changes are saved, but cannot be shown right now";

export function Bar() {
  const page = useCanvas(Festival);
  const empty = useNodes(Banner).length === 0;
  const leftOut = useLeftOut();
  const { state, why, hasUnreadable, isOlder } = useSaveState();
  const you = useYou();
  const heading = useRef<HTMLHeadingElement>(null);
  const watch = useWatchEdit();
  const needsReview = useUnsaved().length > 0;
  const statusText = state === "saved" && needsReview ? "Changes to review" : states[state];

  const words =
    [
      ...((state === "saved" && why !== null) || why === "cannot_load" ? [] : [statusText]),
      ...(why === null || (isOlder && why === "read_only") ? [] : [reasons[why]]),
      ...(isOlder && why !== "loading" ? [older] : []),
      ...(isOlder && why === "read_only" ? ["New changes wait"] : []),
    ].join(". ") +
    (why === "cannot_load" && state === "on_this_device"
      ? " Your changes wait on this device."
      : "");

  return (
    <header>
      <div className="bar">
        <h1 ref={heading} tabIndex={-1}>
          Festival page
        </h1>
        <p role="status">{words}</p>
        {you && <p>Editing as {you.id}</p>}
      </div>
      {hasUnreadable && (
        <p role="alert">
          A closed tab has changes that this page cannot read. They stay on this device.
        </p>
      )}
      {leftOut > 0 && <p role="alert">Components this page cannot show: {leftOut}</p>}
      {empty && leftOut === 0 && (
        <div className="empty">
          <p>Start with a banner and two sets. Both editors share this page.</p>
          <button
            type="button"
            onClick={() => {
              heading.current?.focus();

              watch(page.initialize(firstPage()));
            }}
          >
            Create festival page
          </button>
        </div>
      )}
    </header>
  );
}
