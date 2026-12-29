import { board } from "../../apps/www/src/drawing/board.ts";
import { button, element, label, paper } from "../../apps/www/src/drawing/controls.ts";
import { openDrawing } from "./client.ts";
import { sharedMenu } from "./menu.ts";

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
  const menu = sharedMenu((id) => view.jumpTo(id));
  room.join(paper);

  function render() {
    const { author, position, problem, status: text } = room.notice();
    status.textContent = text;
    status.dataset["writer"] = author;
    status.title = problem;
    view.render(room.marks());
    menu(author, position, room.confirmedMine());
  }

  const unsubscribe = room.subscribe(render);
  render();
  label("fallback").hidden = true;
  label("controls").inert = false;
  window.addEventListener(
    "pagehide",
    () => {
      unsubscribe();
      view.dispose();
      room.close();
    },
    { once: true },
  );
}
