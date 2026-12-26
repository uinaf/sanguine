import { LocalServer, runMain } from "@sanguine.build/effect/server";
import { postgres } from "@sanguine.build/journal/postgres";

import { pool } from "../pool.ts";
import { page } from "./page.ts";
import { Plan } from "./plan.ts";
import { planner } from "./planner.ts";

const port = Number(process.env["PORT"] ?? 4000);
const storage = postgres(pool);

runMain(LocalServer.launch({ canvases: [Plan], agents: [planner], page, port, storage }));
