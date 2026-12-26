import { sleepCases } from "../sleep/cases.ts";
import { guards } from "../sleep/state.ts";
import { sleepStories } from "../sleep/stories.ts";
import { testCases } from "./cases.ts";

testCases(sleepCases, sleepStories, guards);
