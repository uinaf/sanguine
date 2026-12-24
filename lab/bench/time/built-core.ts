import { digest, readBuilt } from "../../../tools/built.ts";
import { tools } from "../../../tools/toolchain.ts";

console.log(JSON.stringify({ core: digest(await readBuilt("core")), blood: tools.blood.version }));
