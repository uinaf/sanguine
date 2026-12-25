import { leaseCases } from "../lease/cases.ts";
import { guards } from "../lease/state.ts";
import { leaseStories } from "../lease/stories.ts";
import { testCases } from "./cases.ts";

testCases(leaseCases, leaseStories, guards);
