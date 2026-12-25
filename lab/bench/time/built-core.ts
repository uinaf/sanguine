import { digest, readBuilt } from "../../../tools/built.ts";

console.log(JSON.stringify({ core: digest(await readBuilt("core")) }));
