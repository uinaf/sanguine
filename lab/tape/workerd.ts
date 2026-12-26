import { play } from "./player.ts";
import module from "../../blood/dist/core.wasm";

export default {
  async fetch(request: Request): Promise<Response> {
    try {
      const tape = new Uint8Array(await request.arrayBuffer());
      const start = performance.now();
      const result = await play(module, tape);

      return Response.json({ ...result, seconds: (performance.now() - start) / 1000 });
    } catch (error) {
      return Response.json({
        stories: 0,
        sentEdits: 0,
        steps: 0,
        seconds: 0,
        wrong: {
          seed: 0,
          core: 0,
          step: 0,
          why: error instanceof Error ? error.message : String(error),
        },
      });
    }
  },
};
