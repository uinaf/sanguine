import { roomCases } from "../room/cases.ts";
import { guards } from "../room/state.ts";
import { roomStories } from "../room/stories.ts";
import { testCases } from "./cases.ts";

testCases(roomCases, roomStories, guards, ["an owner looks for its batch in the log"]);
