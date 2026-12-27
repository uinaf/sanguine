/// <reference types="node" />
import { execFileSync } from "node:child_process";

const revision = execFileSync("git", ["rev-parse", "HEAD"], { encoding: "utf8" }).trim();
export const source = `https://github.com/uinaf/sanguine/blob/${revision}`;

export const packages = [
  [
    "core",
    "Define a canvas",
    "Share the same node definitions between the page and server. The page previews edits with the same WebAssembly module that decides them on the server. Start with /define to describe each field and its allowed values.",
  ],
  [
    "client",
    "Open a canvas with Promises",
    "Use openCanvas from /browser to keep a page in sync. Show the save state alongside the edit controls. A pending edit can survive a reload in browser storage, even when the server has yet to see it.",
  ],
  [
    "effect",
    "Use Effect 4",
    "Define fields with Schema and write the planner with Effect. An edit can succeed as an Effect and still return a refusal. Inspect the result or use mustSave to treat a refusal as an error.",
  ],
  [
    "react",
    "Show live cards",
    "Give LiveCanvas a view for each kind of node. Inside that view, useCanvas gives you the plan to edit. Use useSaveState for the status bar and useUnsaved for work that needs review.",
  ],
  [
    "server",
    "Run a local server",
    "Start one Node process with startLocalServer. Give each person a separate port. The starter uses SQLite and trusts local users. Keep it off the public internet. The page looks for agents on its own origin.",
  ],
  [
    "cloudflare",
    "Test a Durable Object",
    "Use this host only in tests. Keep it off the public internet. After a restart it can forget who lost access. With cloudflareServer, each canvas gets one object for its room, agents and journal. A restart ends the script but keeps its saved edits. Check the unfinished run before starting another.",
  ],
  [
    "room",
    "Host open canvases",
    "Use openRooms when you supply your own host. Provide the journal, clock and connections. The room groups edits and waits for storage before reporting a save. Relaying drag positions alone does not draw them on the page.",
  ],
  [
    "journal",
    "Choose storage",
    "Use /sqlite for one process, /postgres for a database you operate or /object for Durable Object storage. A room can start from a checked snapshot. A page still reads the entire log.",
  ],
  [
    "checker",
    "Check a snapshot",
    "Use checkSnapshot to compare the snapshot against a replay of the log. Run the check away from the room with /thread so readers can keep working.",
  ],
  [
    "access",
    "Issue canvas passes",
    "Your backend identifies a person and signs a short-lived pass for one canvas. The local starter has no login. Adding a pass signer alone does not secure it.",
  ],
  [
    "testing",
    "Test your app",
    "Use startApp to exercise your agent and restart its server in a test. If you implement storage, use testJournal from /journal to check how it handles interrupted writes.",
  ],
  [
    "artifacts",
    "Describe a tree of files",
    "Use /tree to check file paths and /revision to name immutable revisions. The starter does not load artifacts. Budget memory for copies of files during a save.",
  ],
  [
    "proto",
    "Read protocol messages",
    "Use /v1 for the binary messages shared by the client and server. Use /v1/json to inspect the same messages as JSON. Check the protocol limits before accepting data.",
  ],
  [
    "proto-effect",
    "Read messages with Schema",
    "Use /v1 for Effect 4 schemas of protocol messages. Keep the proto package for encoding and decoding bytes.",
  ],
] as const;
