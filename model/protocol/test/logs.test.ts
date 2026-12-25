import { logsCases } from "../logs/cases.ts";
import { guards } from "../logs/state.ts";
import { logsStories } from "../logs/stories.ts";
import { testCases } from "./cases.ts";

testCases(logsCases, logsStories, guards);
