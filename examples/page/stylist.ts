import { defineAgent } from "@sanguine.build/client/agent";

import { Festival, Show } from "./design.ts";

export const stylist = defineAgent(Festival, {
  name: "Stylist",
  task: "Feature the opening set",
  run: async (canvas) => {
    const sets = canvas.list(Show).toSorted((a, b) => a.y - b.y);

    const changes = sets.flatMap((show, index) => {
      const variant = index === 0 ? "Filled" : "Plain";

      return show.variant === variant ? [] : [Show.update(show, { variant })];
    });

    if (changes.length === 0) {
      return "The opening set is already featured";
    }

    const answer = await canvas.edit(changes);

    if (answer.status !== "saved") {
      throw new Error("Could not change the set styles");
    }

    return "Featured the opening set";
  },
});
