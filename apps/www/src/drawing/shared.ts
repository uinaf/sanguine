import { openDrawing } from "@sanguine.build/client/browser";
import type { DrawingState, OpenDrawing } from "@sanguine.build/client/drawing";
import type { Callbacks, Mark, surface } from "@sanguine.build/client/editor";
import { object, parse, string } from "valibot";
import { agentBar } from "./agent-bar.ts";
import { button, element, label } from "./controls.ts";
import { placeKeptMs } from "./limits.ts";
import { peersLayer } from "./peers.ts";

export type BoardCallbacks = Pick<Callbacks, "save" | "presence" | "strokePreview" | "drag"> & {
  readonly saveAll: NonNullable<Callbacks["saveAll"]>;
  readonly addAll: NonNullable<Callbacks["addAll"]>;
};

type Board = (callbacks: BoardCallbacks) => ReturnType<typeof surface>;

function notice({ why, isSaved, waiting, keeping, canEdit }: DrawingState, onDevice: boolean) {
  if (!onDevice) {
    return "Not stored · Keep open";
  }

  if (keeping) {
    return "Saving to device…";
  }

  switch (why) {
    case "too_many_people":
      return "Room full. Retrying…";
    case "no_access":
      return "Access denied · Reload to sign in";
    case "no_pass":
    case "offline":
      return waiting ? "Offline · On device" : "Offline";
    case "loading":
      return "Connecting…";
    case "paused":
      return "Paused";
    case "view_only":
    case "read_only":
      return "View only";
    case "device_blocked":
    case "device_full":
      return "Device storage unavailable";
    case "page_too_old":
      return "Reload to update";
    case "cannot_load":
    case "needs_snapshot":
      return "Cannot load the drawing";
    case "server_quiet":
      return "Waiting for server…";
    case "storage_full":
    case "too_fast":
    case "too_many_unsaved":
      return "Not saved";
    case null:
      break;
  }

  if (!canEdit) {
    return "Connecting…";
  }

  if (waiting) {
    return "Saving…";
  }

  return isSaved ? "Saved" : "Not saved";
}

async function share() {
  const control = button("share");

  try {
    await navigator.clipboard.writeText(`${location.origin}/`);
    control.textContent = "Copied";
    control.onblur = () => {
      control.textContent = "Share";
    };
  } catch {
    window.prompt("Copy this link to share the canvas", `${location.origin}/`);
  }
}

function recovery(room: OpenDrawing) {
  const panel = label("recovery");
  const reason = label("reason");
  let shown: string | undefined;
  let busy = false;
  let failed: { id: string; message: string } | undefined;
  let pressed: HTMLButtonElement | undefined;

  panel.onkeydown = (event) => {
    const disabled = panel.querySelector('button:focus[aria-disabled="true"]') !== null;

    if ((event.repeat || disabled) && (event.key === "Enter" || event.key === " ")) {
      event.preventDefault();
    }
  };

  panel.addEventListener("focusout", ({ relatedTarget }) => {
    if (relatedTarget !== button("send") && relatedTarget !== button("drop")) {
      queueMicrotask(render);
    }
  });

  function render() {
    const focused = document.activeElement;
    const restore = focused?.matches("#send, #drop") ? focused.id : undefined;
    const changes = room.unsaved();
    const current = changes.find((change) => change.id === shown);
    const keeps = current?.canSendAgain || (restore && current?.isChecking);
    const next = changes.find((change) => change.canSendAgain) ?? changes[0];
    const first = keeps ? current : next;

    if (shown !== first?.id) {
      for (const control of [button("send"), button("drop")]) {
        control.replaceWith(control.cloneNode(true));
      }

      shown = first?.id;
      failed = undefined;
    }

    panel.hidden = !first;

    if (!first) {
      return;
    }

    label("pending").textContent =
      changes.length === 1 ? "Unsaved change" : `${changes.length} unsaved changes`;
    const message = `${first.message} ${first.next}`;

    if (failed && (failed.id !== first.id || failed.message !== message)) {
      failed = undefined;
    }

    const text = failed ? "Couldn’t finish. Check the drawing before trying again." : message;

    if (reason.textContent !== text) {
      reason.textContent = text;
    }

    const send = button("send");
    const drop = button("drop");
    const { why, canEdit } = room.state();

    const checking = first.isChecking && restore === "send";

    send.hidden = !first.canSendAgain && !checking;
    send.textContent = first.code === "never_sent" ? "Send now" : "Send again";

    function offer(control: HTMLButtonElement, disabled: boolean, choose: () => void) {
      control.disabled = disabled && restore !== control.id;
      control.ariaDisabled = String(disabled);
      control.onpointerdown = () => {
        pressed = disabled ? undefined : control;
      };

      control.onclick = (event) => {
        const here = event.detail === 0 || pressed === control;
        pressed = undefined;

        if (here && !disabled) {
          choose();
        }
      };
    }

    offer(send, busy || !canEdit || why !== null || !first.canSendAgain, () => {
      if (first.code !== "unknown" || window.confirm(message)) {
        void act(first.id, message, room.sendAgain);
      }
    });

    offer(drop, busy, () => {
      if (window.confirm("Discard this change from this device?")) {
        void act(first.id, message, room.drop);
      }
    });

    if (restore && document.activeElement === document.body) {
      button(restore).focus({ preventScroll: true });
    }
  }

  async function act(id: string, message: string, change: (id: string) => Promise<void>) {
    busy = true;
    failed = undefined;
    render();

    try {
      await change(id);
    } catch {
      failed = { id, message };
    } finally {
      busy = false;
      render();
    }
  }

  return render;
}

const Claims = object({ sub: string() });

function writerIn(pass: string) {
  try {
    const [, claims = ""] = pass.split(".");

    return parse(Claims, JSON.parse(atob(claims.replaceAll("-", "+").replaceAll("_", "/")))).sub;
  } catch {
    return undefined;
  }
}

async function askForPass() {
  const answer = await fetch("/profile/pass", {
    method: "POST",
    headers: { "X-Requested-With": "XMLHttpRequest" },
    redirect: "error",
    cache: "no-store",
  });

  return { status: answer.status, pass: answer.status === 200 ? await answer.text() : "" };
}

function newSignIn(you: () => string | null, onChange: () => void) {
  let expired = false;
  let isOver = false;
  let asked = 0;
  let settled = 0;

  function become(now: boolean) {
    expired = now;
    onChange();
  }

  function stop(hasExpired: boolean) {
    isOver = true;
    become(hasExpired);

    return null;
  }

  async function getPass() {
    asked += 1;
    const call = asked;
    const { status, pass } = await askForPass();

    if (isOver) {
      return null;
    }

    if (call <= settled) {
      throw new Error("A later answer has settled this.");
    }

    if (status === 401) {
      settled = call;
      become(true);
      throw new Error("The sign-in has ended.");
    }

    if (status === 403) {
      return stop(false);
    }

    if (call < asked) {
      throw new Error("The page has asked for another pass.");
    }

    const writer = writerIn(pass);

    if (status !== 200 || writer === undefined) {
      throw new Error("Couldn’t connect to the preview.");
    }

    const established = you();

    if (established !== null && writer !== established) {
      return stop(true);
    }

    settled = call;
    become(false);

    return pass;
  }

  return { getPass, hasExpired: () => expired };
}

export async function join(board: Board) {
  const status = label("save");
  const invitation = element<HTMLElement>(".invitation");
  let view: ReturnType<Board> | undefined;
  let show: ReturnType<typeof peersLayer> | undefined;
  let prior: ReadonlyArray<Mark> | undefined;
  let places: ReturnType<OpenDrawing["drags"]> | undefined;
  let loaded = false;
  const signIn = newSignIn(() => (view ? room.state().you : null), render);

  const room = await openDrawing({
    id: "drawing",
    url: "/sanguine/canvas/drawing",
    presence: `/presence?stream=${crypto.randomUUID()}`,
    getPass: signIn.getPass,
    placeKeptMs,
    onChange: render,
  });

  const recover = recovery(room);
  const agents = agentBar(room, (at, screen, factor) => view?.look(at, screen, factor) ?? false);

  function render() {
    if (!view) {
      return;
    }

    const state = room.state();
    const expired = signIn.hasExpired();
    const enabled = loaded && state.canEdit && !expired;
    label("controls").inert = !enabled;
    label("studio").inert = !enabled;
    button("add-agent").disabled = !enabled;

    const onDevice = room.unsaved().every((change) => change.isOnDevice);

    const text =
      expired && !state.keeping && onDevice ? "Reload to sign in" : notice(state, onDevice);

    if (status.textContent !== text) {
      status.textContent = text;
    }

    recover();
    const marks = room.marks();

    if (prior !== marks) {
      invitation.hidden ||= marks.some(({ ink }) => ink !== "");
      view.render(marks);
      prior = marks;
    }

    const drags = room.drags();

    if (places !== drags) {
      view.drags(drags);
      places = drags;
    }

    show?.render(room.peers());
    agents.render();
  }

  function watch(saving: Promise<void>) {
    invitation.hidden = true;
    void saving.catch(() => {
      status.textContent = "Not saved";
    });
  }

  try {
    window.scrollTo(0, 0);
    label("studio").hidden = false;
    view = board({
      presence: room.showPresence,
      drag: room.showDrag,
      save: (id, ink) => watch(room.save(id, ink)),
      saveAll: (changes) => watch(room.saveAll(changes)),
      addAll(inks) {
        const { ids, saved } = room.addAll(inks);
        watch(saved);

        return ids;
      },
    });
    show = peersLayer();
    render();
    void room.loaded.then(
      () => {
        loaded = true;
        render();
      },
      () => {
        if (view) {
          status.textContent = "Unavailable";
        }
      },
    );
    button("share").onclick = () => void share();
  } catch (cause) {
    show?.close();
    view?.dispose();
    room.close();
    throw cause;
  }

  window.addEventListener("pagehide", (event) => {
    if (!event.persisted) {
      show?.close();
      view?.dispose();
      view = undefined;
      room.close();
    }
  });
}
