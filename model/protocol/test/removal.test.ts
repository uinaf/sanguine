import { removalCases } from "../removal/cases.ts";
import { guards } from "../removal/state.ts";
import { removalStories } from "../removal/stories.ts";
import { testCases } from "./cases.ts";

testCases(removalCases, removalStories, guards);
