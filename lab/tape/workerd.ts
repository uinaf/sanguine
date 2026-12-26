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
      return new Response(error instanceof Error ? error.message : String(error), { status: 500 });
    }
  },
};
