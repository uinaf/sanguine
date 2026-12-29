import { Editor } from "@sanguine.build/react/editor";
import { useState } from "react";

import { type Plan, PlanningCard } from "./PlanningCard.tsx";

const firstPlan: Plan = { x: -120, y: -200, title: "Offsite", notes: "Book the train" };

const asked = new URLSearchParams(location.search);
const id = asked.get("room");
const presence = asked.get("presence");
const room = id === null ? undefined : { id, ...(presence === null ? null : { presence }) };

export function App() {
  const [plan, setPlan] = useState(firstPlan);
  const [isPaper, setIsPaper] = useState(false);

  return (
    <>
      <Editor
        className={isPaper ? "paper" : ""}
        label="Planning board"
        room={room}
        controls={
          <button type="button" aria-pressed={isPaper} onClick={() => setIsPaper(!isPaper)}>
            Paper
          </button>
        }
      >
        <PlanningCard plan={plan} onChange={setPlan} />
      </Editor>
      {room !== undefined && <p className="note">Only you see the card. The drawing is shared.</p>}
    </>
  );
}
