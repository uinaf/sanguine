import { readersCases } from "../readers/cases.ts";
import { guards } from "../readers/state.ts";
import { readersStories } from "../readers/stories.ts";
import { testCases } from "./cases.ts";

testCases(readersCases, readersStories, guards);
