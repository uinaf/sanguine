import { object, parseJson, pipe, safeParse, string, uuid, type InferOutput } from "valibot";
import {
  Delivery,
  maxBytes,
  maxPoints,
  retryMs,
  type Sample,
  sampleMs,
  staleMs,
} from "./limits.ts";

const Message = pipe(string(), parseJson(), Delivery);

function svg<K extends keyof SVGElementTagNameMap>(tag: K, attrs: Record<string, string>) {
  const node = document.createElementNS("http://www.w3.org/2000/svg", tag);

  for (const [name, value] of Object.entries(attrs)) {
    node.setAttribute(name, value);
  }

  return node;
}

function peer(writer: string) {
  const group = svg("g", { "data-peer": writer, "pointer-events": "none", "aria-hidden": "true" });

  const line = svg("polyline", {
    fill: "none",
    "stroke-width": "4",
    "stroke-linecap": "round",
    "stroke-linejoin": "round",
    opacity: "0.8",
  });

  const cursor = svg("g", {});

  const text = svg("text", {
    x: "19",
    y: "29",
    fill: "#fff",
    "font-size": "12",
    "font-family": "OpenMono, monospace",
  });

  text.textContent = writer;
  cursor.append(
    svg("path", { d: "M0 0L6 19L10 10L19 6Z", fill: "#dc1f3a", stroke: "#fff" }),
    svg("rect", { x: "12", y: "13", width: "135", height: "23", rx: "4", fill: "#ac1530" }),
    text,
  );
  group.append(line, cursor);

  return { group, line, cursor, key: "" };
}

const stored = pipe(string(), parseJson(), object({ stroke: pipe(string(), uuid()) }));

export function presence(
  paper: Pick<SVGSVGElement, "getScreenCTM" | "append" | "addEventListener">,
) {
  let socket: WebSocket;
  let connecting: number;
  let stream: { connection: string; joined: number } | undefined;
  let retry: ReturnType<typeof setTimeout> | undefined;
  const peers = new Map<string, ReturnType<typeof peer>>();
  const received = new Map<string, { sequence: number; until: number }>();
  const controller = new AbortController();
  const { signal } = controller;
  let latest: InferOutput<typeof Sample> = null;
  let captured: number | undefined;
  let drawing: number | undefined;
  let stroke: string | null = null;
  let released: string | null = null;
  const confirmed = new Set<string>();
  let tags = new Map<string, { ink: string; stroke: string | undefined }>();

  function sample(event: PointerEvent) {
    const matrix = paper.getScreenCTM();

    if (!matrix || !event.isPrimary) {
      return;
    }

    const { x, y } = new DOMPoint(event.clientX, event.clientY).matrixTransform(matrix.inverse());
    released = null;
    const at: [number, number] = [Math.round(x * 10) / 10, Math.round(y * 10) / 10];
    const trail = drawing === event.pointerId && latest ? latest.trail : [];

    if (drawing === event.pointerId) {
      if (trail.length === maxPoints) {
        trail.splice(0, 1);
      }

      trail.push(at);
    }

    latest = {
      at,
      stroke,
      trail,
      color: document.querySelector('#red[aria-pressed="true"]') ? "red" : "white",
    };
    captured = performance.now();
  }

  function hide() {
    latest = null;
    released = null;
    stroke = null;
    drawing = undefined;
    captured = performance.now();
  }

  paper.addEventListener(
    "pointerdown",
    (event) => {
      if (!event.isPrimary) {
        hide();

        return;
      }

      latest = null;

      if (event.button === 0 && document.querySelector('[data-tool="pen"][aria-pressed="true"]')) {
        drawing = event.pointerId;
        stroke = crypto.randomUUID();
      }

      sample(event);
    },
    { signal },
  );
  paper.addEventListener("pointermove", sample, { signal });
  paper.addEventListener(
    "pointerup",
    (event) => {
      const ended = stroke;
      drawing = undefined;
      stroke = null;
      sample(event);
      released = ended;
    },
    { signal },
  );
  paper.addEventListener("pointercancel", hide, { signal });
  paper.addEventListener("pointerleave", hide, { signal });
  window.addEventListener("blur", hide, { signal });

  function remove(tab: string) {
    peers.get(tab)?.group.remove();
    peers.delete(tab);
  }

  function receive(event: MessageEvent) {
    const message = safeParse(Message, event.data);

    if (!message.success || event.target !== socket || signal.aborted) {
      return;
    }

    if ("joined" in message.output) {
      stream ??= { connection: message.output.joined, joined: performance.now() };

      return;
    }

    const { connection, tab, writer, sequence, elapsed, sample: incoming } = message.output;
    const now = performance.now();
    const until = Math.min(now, connecting + elapsed) + staleMs;

    if (
      connection !== stream?.connection ||
      until <= now ||
      sequence <= (received.get(tab)?.sequence ?? 0)
    ) {
      return;
    }

    const key = `${writer}:${incoming?.stroke}`;

    if (confirmed.has(key)) {
      return;
    }

    received.set(tab, { sequence, until });

    if (!incoming) {
      remove(tab);

      return;
    }

    let remote = peers.get(tab);

    if (!remote) {
      remote = peer(writer);
      peers.set(tab, remote);
      paper.append(remote.group);
    }

    remote.key = key;
    const trail = incoming.stroke ? incoming.trail : [];
    remote.line.toggleAttribute("data-preview", trail.length > 0);
    remote.line.setAttribute("points", trail.join(" "));
    remote.line.setAttribute("stroke", incoming.color === "red" ? "#dc1f3a" : "#f8f8f8");
    remote.cursor.setAttribute(
      "transform",
      `translate(${incoming.at.join(" ")}) scale(${1 / (paper.getScreenCTM()?.a ?? 1)})`,
    );
  }

  let timer = setTimeout(tick, sampleMs);

  function tick() {
    const now = performance.now();

    for (const [tab, { until }] of received) {
      if (now >= until) {
        remove(tab);
        received.delete(tab);
      }
    }

    if (
      stream &&
      captured !== undefined &&
      socket.readyState === WebSocket.OPEN &&
      socket.bufferedAmount < maxBytes
    ) {
      if (captured >= stream.joined && now - captured < staleMs) {
        socket.send(
          JSON.stringify({
            connection: stream.connection,
            elapsed: captured - stream.joined,
            sample: latest,
          }),
        );
      }

      captured = undefined;
    }

    timer = setTimeout(tick, sampleMs);
  }

  function connect() {
    connecting = performance.now();
    stream = undefined;
    captured = undefined;
    latest = null;
    released = null;
    socket = new WebSocket("/presence");
    socket.onmessage = receive;

    socket.onclose = () => {
      stream = undefined;

      for (const tab of peers.keys()) {
        remove(tab);
      }

      received.clear();

      if (!signal.aborted) {
        retry = setTimeout(connect, retryMs);
      }
    };
  }

  connect();

  return {
    leave() {
      controller.abort();

      for (const tab of peers.keys()) {
        remove(tab);
      }

      clearTimeout(timer);
      clearTimeout(retry);
      socket.close();
    },
    tag(ink: string) {
      return stroke ? JSON.stringify({ ...JSON.parse(ink), stroke }) : ink;
    },
    refuse(ink: string) {
      const result = safeParse(stored, ink);

      if (result.success && released === result.output.stroke) {
        hide();
      }
    },
    reconcile(marks: ReadonlyArray<{ id: string; writer: string; ink: string }>) {
      confirmed.clear();
      const current = new Map<string, { ink: string; stroke: string | undefined }>();

      for (const { id, writer, ink } of marks) {
        let tag = tags.get(id);

        if (tag?.ink !== ink) {
          const result = safeParse(stored, ink);
          tag = { ink, stroke: result.success ? result.output.stroke : undefined };
        }

        current.set(id, tag);

        if (tag.stroke) {
          confirmed.add(`${writer}:${tag.stroke}`);
        }
      }

      tags = current;

      for (const remote of peers.values()) {
        if (confirmed.has(remote.key)) {
          remote.line.removeAttribute("data-preview");
          remote.line.removeAttribute("points");
        }
      }
    },
  };
}
