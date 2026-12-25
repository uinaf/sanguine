import module from "core.wasm"; import { play } from "./player.ts";
export default { async fetch(request: Request): Promise<Response> { return Response.json(await play(module, new Uint8Array(await request.arrayBuffer()))); } };
