import { LiveCanvas } from "@sanguine.build/react";
import { createRoot } from "react-dom/client";

import { Plan } from "../plan.ts";
import { Bar } from "./Bar.tsx";
import { KeepInput } from "./problems.tsx";
import { TaskCard } from "./TaskCard.tsx";
import { Unsaved } from "./Unsaved.tsx";

const root = document.querySelector("#root");

if (root === null) {
  throw new Error("index.html has no element with the id root");
}

const views = { task: TaskCard };

createRoot(root).render(
  <KeepInput>
    <LiveCanvas canvas={Plan} views={views}>
      <Unsaved />
      <Bar />
    </LiveCanvas>
  </KeepInput>,
);
