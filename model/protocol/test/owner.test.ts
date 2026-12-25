import { ownerCases } from "../owner/cases.ts";
import { guards } from "../owner/state.ts";
import { ownerStories } from "../owner/stories.ts";
import { testCases } from "./cases.ts";

testCases(ownerCases, ownerStories, guards);
