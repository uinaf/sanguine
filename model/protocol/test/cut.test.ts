import { cutCases } from "../cut/cases.ts";
import { guards } from "../cut/state.ts";
import { cutStories } from "../cut/stories.ts";
import { testCases } from "./cases.ts";

testCases(cutCases, cutStories, guards);
