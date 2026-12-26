// @ts-nocheck
import { startLocalServer } from "../../../server/src/start.ts";
import { Plan } from "../../../../examples/main-demo/plan.ts";
await startLocalServer({ canvases: [Plan], port: Number(process.argv[2]), file: process.argv[3] });
