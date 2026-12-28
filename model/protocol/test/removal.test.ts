import { expect, test } from "vite-plus/test";
import { removalCases } from "../removal/cases.ts";
import { guards, startOf, type Config } from "../removal/state.ts";
import { stepsOf } from "../removal/steps.ts";
import { removalStories } from "../removal/stories.ts";
import { testCases } from "./cases.ts";

testCases(removalCases, removalStories, guards);

test("only removal shuts out Ben and his agent when both are reading", () => {
  for (const endsRuns of [false, true]) {
    const config: Config = {
      endsRuns,
      servers: 1,
      has: { edit: false, agent: true },
      trap: "a change of Ann",
      isUnreadable: false,
      without: new Set(),
    };

    let state = startOf(config);
    const steps = () => stepsOf(config, () => true, state);

    for (const name of [
      "a change of Ann is stored",
      "A opens the canvas again",
      "Ben comes to A with the old pass",
      "the agent comes to A with the old pass",
    ]) {
      const move = steps().find((each) => each.name === name);

      if (!move) {
        throw new Error(`Missing step: ${name}`);
      }

      state = move.next;
    }

    const reader = { at: "A", pass: "old" };
    expect(state.connections).toEqual({ Ben: reader, "the agent": reader });
    const replies = steps().filter((each) => each.reply !== undefined);
    expect(replies).toHaveLength(1);
    const [call] = replies;
    expect(call?.reply).toBe(endsRuns ? "out_here_only" : "not_yet");
    expect(call?.next.connections).toEqual(
      endsRuns ? { Ben: null, "the agent": null } : { Ben: reader, "the agent": reader },
    );
  }
});
