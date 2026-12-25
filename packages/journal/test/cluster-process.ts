import { tools } from "../../../tools/toolchain.ts";
import { startCluster } from "./cluster.ts";

const { at } = await startCluster(tools.postgres);

process.send?.(at("postgres").host);
