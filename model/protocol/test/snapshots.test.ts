import { snapshotsCases } from "../snapshots/cases.ts";
import { guards } from "../snapshots/state.ts";
import { snapshotsStories } from "../snapshots/stories.ts";
import { testCases } from "./cases.ts";

testCases(snapshotsCases, snapshotsStories, guards, [
  "a start takes the newest usable snapshot",
  "a start takes no snapshot from before the start of the log",
  "a snapshot waits for no other one",
  "a snapshot is newer than the last checked one",
  "a part is written only before the snapshot is stored",
  "a check starts from a snapshot that is not newer",
  "the entry at the older snapshot stays",
  "both snapshots are usable, and not only whole",
  "a reader takes no snapshot from before the start of the log",
  "a damaged snapshot stays when the next one cannot be checked",
]);
