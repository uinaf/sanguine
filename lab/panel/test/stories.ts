import type { Story } from "../../sim/src/story.ts";

const day = { seed: 1, calm: true, tabs: 2, servers: 1, last: 1, lasts: 12_000 };

/** The product keeps every promise in these, so they stay as they are when a bug is fixed. */
export const busy: Story = {
  ...day,
  steps: [
    { do: "edit", at: 1000, tab: 1, act: "create", card: 1, id: 1 },
    { do: "cut", at: 3000, tab: 2, how: "clean" },
    { do: "edit", at: 5000, tab: 1, act: "move", card: 1, id: 2 },
    { do: "kill", at: 7000, server: 1, when: "now", down: 1000, vanishes: false, gently: false },
    { do: "edit", at: 9000, tab: 2, act: "create", card: 2, id: 3 },
  ],
};

/** Nobody made card 1, so the server refuses the move. */
export const refused: Story = {
  ...day,
  steps: [{ do: "edit", at: 1000, tab: 1, act: "move", card: 1, id: 1 }],
};
