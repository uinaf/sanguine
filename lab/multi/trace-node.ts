import { startLocalServer } from "../../packages/server/src/start.ts";
import { Drawing } from "../page/stroke.ts";

await startLocalServer({ canvases: [Drawing], port: Number(process.argv[2]) });
