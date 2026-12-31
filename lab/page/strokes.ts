import { openTab } from "@sanguine.build/client/browser";
import { historyOf, openOn, reviewState } from "@sanguine.build/client/inside";
import { decodeClientMessage, decodeServerMessage } from "@sanguine.build/proto/v1";
import { Drawing, Stroke } from "./stroke.ts";

export type Delivery = "both" | "answer" | "entry" | "neither";

const errors: Array<string> = [];

const tab = await openTab({
  url: "/sanguine/canvas/drawing",
  id: Drawing.name,
  report: (error) => errors.push(error.message),
});

const sent: Array<Array<number>> = [];
const entries: Array<Array<number>> = [];
const answers: Array<Array<number>> = [];
const withheld: Array<string> = [];
let delivery: Delivery = "both";
let receipt: string | undefined;
let drawing = false;
let early = false;
let confirmed = false;

const canvas = await openOn(Drawing, Drawing.name, {
  ...tab,
  connect(listener) {
    const socket = tab.connect({
      ...listener,
      closed() {
        delivery = "both";
        listener.closed();
      },
      received(bytes) {
        const message = decodeServerMessage(bytes);

        if (!message.ok) {
          throw new Error("Invalid server frame");
        }

        const { kind } = message.value;

        if (kind.case === "answer") {
          answers.push(Array.from(bytes));

          if (delivery === "entry" || delivery === "neither") {
            withheld.push("answer");

            return;
          }

          confirmed = kind.value.outcome.case === "saved";
        }

        if (kind.case === "entries") {
          if (delivery === "answer" || delivery === "neither") {
            withheld.push("entry");

            return;
          }

          for (const [index, entry] of kind.value.entries.entries()) {
            const at = kind.value.after + index;
            entries[at] = Array.from(entry);

            if (drawing) {
              confirmed = true;
            }
          }
        }

        listener.received(bytes);
      },
    });

    return {
      ...socket,
      send(bytes) {
        const message = decodeClientMessage(bytes);

        if (message.ok && message.value.kind.case === "edit") {
          sent.push(Array.from(bytes));
        }

        socket.send(bytes);
      },
    };
  },
});

await canvas.loaded;

const svg = document.createElementNS("http://www.w3.org/2000/svg", "svg");

document.body.append(svg);

function show() {
  if (drawing && !confirmed && canvas.saveState().state === "saved") {
    early = true;
  }

  svg.replaceChildren(
    ...canvas.list(Stroke).map(({ id, ink }) => {
      const path = document.createElementNS("http://www.w3.org/2000/svg", "path");
      path.id = id;
      path.setAttribute("d", ink);
      path.setAttribute("stroke", "black");

      return path;
    }),
  );
}

canvas.subscribe(show);

show();

let start = "";

svg.onpointerdown = (event) => {
  start = `M${event.clientX},${event.clientY}`;
};

svg.onpointerup = (event) => {
  const ink = `${start} L${event.clientX},${event.clientY}`;
  drawing = true;
  void canvas.edit(Stroke.create({ ink })).then((result) => {
    receipt = result.status;
    show();
  });
};

const strokes = {
  deliver: (what: Delivery) => {
    delivery = what;
  },
  read: () => ({
    ...{ sent, entries, answers, withheld, receipt, early, errors },
    person: canvas.you()?.id,
    history: historyOf(canvas).shown,
    position: reviewState(canvas).position,
    save: canvas.saveState(),
    unresolved: canvas.unsaved().length,
    marks: Array.from(svg.children, (path) => ({ id: path.id, ink: path.getAttribute("d") })),
  }),
};

export type Strokes = typeof strokes;

Object.assign(globalThis, { strokes });

document.title = "ready";
