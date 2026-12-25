import { dragsCases } from "../drags/cases.ts";
import { guards } from "../drags/state.ts";
import { dragsStories } from "../drags/stories.ts";
import { testCases } from "./cases.ts";

testCases(dragsCases, dragsStories, guards);
