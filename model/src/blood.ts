import { openCore as openShipped } from "@sanguine.build/core";

import { readBuilt } from "../../tools/built.ts";
import type { OpenCore } from "./core.ts";

const module = await WebAssembly.compile(await readBuilt("core"));

/** The core that ships, opened by the host that ships. */
export const openCore: OpenCore = () => openShipped(module);
