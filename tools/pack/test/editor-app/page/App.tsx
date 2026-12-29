import { Editor } from "@sanguine.build/react/editor";
import { useState } from "react";

import { type Plan, PlanningCard } from "./PlanningCard.tsx";

const firstPlan: Plan = { x: -120, y: -200, title: "Offsite", notes: "Book the train" };

const asked = new URLSearchParams(location.search);
const first = asked.get("room");
const other = asked.get("other");
const presence = asked.get("presence");

const signIn = () => () => Promise.resolve("a pass");

export function App() {
  const [plan, setPlan] = useState(firstPlan);
  const [isPaper, setIsPaper] = useState(false);
  const [id, setId] = useState(first);
  const [getPass, setGetPass] = useState(signIn);

  const room =
    id === null
      ? undefined
      : {
          id,
          getPass,
          url: `/sanguine/canvas/${encodeURIComponent(id)}`,
          ...(presence === null ? null : { presence }),
        };

  return (
    <>
      <Editor
        className={isPaper ? "paper" : ""}
        label="Planning board"
        room={room}
        controls={
          <>
            <button type="button" aria-pressed={isPaper} onClick={() => setIsPaper(!isPaper)}>
              Paper
            </button>
            {other !== null && (
              <>
                <button type="button" onClick={() => setId(id === first ? other : first)}>
                  Other room
                </button>
                <button type="button" onClick={() => setGetPass(signIn)}>
                  Sign in
                </button>
              </>
            )}
          </>
        }
      >
        <PlanningCard plan={plan} onChange={setPlan} />
      </Editor>
      {room !== undefined && <p className="note">Only you see the card. The drawing is shared.</p>}
    </>
  );
}
