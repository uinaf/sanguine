import { startLocalServer } from "../src/start.ts";
import { hosted } from "./host-canvases.ts";

await startLocalServer({ ...hosted, port: Number(process.argv[2]) });
