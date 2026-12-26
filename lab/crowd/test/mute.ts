import { setTimeout as sleep } from "node:timers/promises";

import { serve } from "../src/part.ts";

serve({
  work: async () => {
    await sleep(60_000);
  },
});
