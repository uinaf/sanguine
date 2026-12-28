import type { LiveCanvas } from "@sanguine.build/client/inside";
import type { AnyCanvas } from "@sanguine.build/core/define";
import { createElement } from "react";
import { renderToString } from "react-dom/server";

import { Around } from "../src/hooks.ts";
import { type AgentRun, useAgentRuns } from "../src/react.ts";

export function readRuns<C extends AnyCanvas>(open: LiveCanvas<C>) {
  let runs: ReadonlyArray<AgentRun<C>> = [];

  function List() {
    runs = useAgentRuns(open.canvas);

    return null;
  }

  renderToString(createElement(Around, { value: open }, createElement(List)));

  return runs;
}
