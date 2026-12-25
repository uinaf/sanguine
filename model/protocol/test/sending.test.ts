import { sendingCases } from "../sending/cases.ts";
import { guards } from "../sending/state.ts";
import { sendingStories } from "../sending/stories.ts";
import { testCases } from "./cases.ts";

testCases(sendingCases, sendingStories, guards);
