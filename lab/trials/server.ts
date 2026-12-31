import { startLocalServer } from "../../packages/server/src/start.ts";
import { person, Plan } from "./tasks.ts";

await startLocalServer({
  canvases: [Plan],
  people: [{ name: person }],
  port: Number(process.env["PORT"]),
});
