import { bindTools, button, element, label, paper } from "./controls.ts";
import { surface, type Callbacks } from "./surface.ts";

export function board(save: Callbacks["save"]) {
  const example = element<SVGSVGElement>("#example");

  const view = surface(
    paper,
    {
      save,
      select: () => {},
      zoom: (percent) => {
        button("fit").textContent = `${percent}%`;
      },
    },
    example,
  );

  const origin = document.createElementNS("http://www.w3.org/2000/svg", "g");
  origin.id = "origin";
  origin.setAttribute("pointer-events", "none");
  origin.setAttribute("fill", "none");
  origin.setAttribute("stroke-linecap", "round");
  origin.setAttribute("stroke-linejoin", "round");
  origin.append(...example.children);
  paper.prepend(origin);
  example.setAttribute("aria-hidden", "true");
  label("fallback").after(example);
  bindTools(view);
  button("in").onclick = () => view.zoom(1.2);
  button("out").onclick = () => view.zoom(1 / 1.2);
  button("fit").onclick = () => {
    view.fit();
    label("options").hidePopover();
  };

  return view;
}
