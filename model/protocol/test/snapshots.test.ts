import { snapshotsCases } from "../snapshots/cases.ts";
import { guards } from "../snapshots/state.ts";
import { snapshotsStories } from "../snapshots/stories.ts";
import { testCases } from "./cases.ts";

testCases(snapshotsCases, snapshotsStories, guards, ["every step checks the fence"]);
