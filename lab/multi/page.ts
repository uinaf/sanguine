import { board } from "../../apps/www/src/drawing/board.ts";
import { button, element, label, paper } from "../../apps/www/src/drawing/controls.ts";
import { openDrawing } from "./client.ts";
import { recoveryDialog } from "./recovery-dialog.ts";

export async function startCanvas() {
  const status = label("save");
  status.textContent = "Connecting…";
  element(".sheet > span").textContent = "Shared rehearsal";
  element(".explanation p").textContent = "Drawings are shared on this local server.";
  element("dialog > p:last-child").textContent = "Drawings are shared on this local server.";
  button("undo").hidden = true;
  button("redo").hidden = true;
  button("about").hidden = true;
  const room = await openDrawing();
  label("studio").hidden = false;
  const view = board((id, ink) => void room.save(id, ink).catch(reportError));
  room.join(paper);
  const recovery = recoveryDialog(status, room);

  function render() {
    recovery.render();
    view.render(room.marks());
  }

  const unsubscribe = room.subscribe(render);
  render();
  label("fallback").hidden = true;
  label("controls").inert = false;
  window.addEventListener(
    "pagehide",
    () => {
      unsubscribe();
      recovery.dispose();
      view.dispose();
      room.close();
    },
    { once: true },
  );
}
