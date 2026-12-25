import { startStates } from "./src/server.ts";

const { url } = await startStates(Number(process.env["PORT"] ?? 4100));

console.log(`Every state: ${url}`);
