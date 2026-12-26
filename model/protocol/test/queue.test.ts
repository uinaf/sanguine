import { queueCases } from "../queue/cases.ts";
import { guards } from "../queue/state.ts";
import { queueStories } from "../queue/stories.ts";
import { testCases } from "./cases.ts";

testCases(queueCases, queueStories, guards);
