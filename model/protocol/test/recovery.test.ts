import { recoveryCases } from "../recovery/cases.ts";
import { guards } from "../recovery/state.ts";
import { recoveryStories } from "../recovery/stories.ts";
import { testCases } from "./cases.ts";

testCases(recoveryCases, recoveryStories, guards);
