import { startLocalServer } from "../../packages/server/src/start.ts";
import { Board, person } from "./tasks.ts";
import { fastTrials } from "./timing.ts";

fastTrials();

await startLocalServer({
  canvases: [Board],
  people: [{ name: person }],
  port: Number(process.env["PORT"]),
});
