import { resendCases } from "../resend/cases.ts";
import { guards } from "../resend/state.ts";
import { resendStories } from "../resend/stories.ts";
import { testCases } from "./cases.ts";

testCases(resendCases, resendStories, guards);
