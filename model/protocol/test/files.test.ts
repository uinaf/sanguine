import { filesCases } from "../files/cases.ts";
import { guards } from "../files/state.ts";
import { filesStories } from "../files/stories.ts";
import { testCases } from "./cases.ts";

testCases(filesCases, filesStories, guards, ["who reads for others is current"]);
