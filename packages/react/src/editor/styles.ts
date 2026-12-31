export const styles = `
/* No weight, so one class of an app can change each of these. */
:where(.sanguine-editor) {
  --sanguine-background: #090909;
  --sanguine-grid: #252525;
  --sanguine-panel: #161616;
  --sanguine-line: #343434;
  --sanguine-text: #fafafa;
  --sanguine-active: #fafafa;
  --sanguine-active-text: #111;
  --sanguine-white-ink: #f8f8f8;
  --sanguine-red-ink: #dc1f3a;
  --sanguine-font: system-ui, sans-serif;
}

.sanguine-editor {
  position: relative;
  isolation: isolate;
  container-type: size;
  overflow: hidden;
  width: 100%;
  height: 100%;
  background: var(--sanguine-background);
  color: var(--sanguine-text);
  font: 14px/1.4 var(--sanguine-font);
}

.sanguine-paper {
  position: absolute;
  inset: 0;
  display: block;
  width: 100%;
  height: 100%;
  outline: none;
  background-image: radial-gradient(circle, var(--sanguine-grid) 1px, transparent 1.5px);
}

.sanguine-paper:focus-visible {
  outline: 2px solid var(--sanguine-active);
  outline-offset: -4px;
}

.sanguine-layer {
  position: absolute;
  top: 0;
  left: 0;
  width: 0;
  height: 0;
  transform-origin: 0 0;
  visibility: hidden;
}

.sanguine-place {
  position: absolute;
  width: max-content;
  pointer-events: none;
}

/* With another tool in the hand, a person draws over it. */
.sanguine-editor[data-tool="select"] .sanguine-place {
  pointer-events: auto;
  touch-action: none;
}

.sanguine-editor [data-item][data-selected="true"] {
  outline: 2px dashed var(--sanguine-white-ink);
  outline-offset: 4px;
}

.sanguine-editor [data-item]:focus-visible {
  outline: 2px solid var(--sanguine-active);
  outline-offset: 4px;
}

.sanguine-trail {
  position: absolute;
  overflow: visible;
  width: 1px;
  height: 1px;
  fill: none;
  stroke: var(--sanguine-white-ink);
  stroke-width: 4;
  stroke-linecap: round;
  stroke-linejoin: round;
  opacity: 0.6;
  pointer-events: none;
}

.sanguine-trail[data-color="red"] {
  stroke: var(--sanguine-red-ink);
}

/* The same size at each zoom. */
.sanguine-peer {
  transform: scale(calc(1 / var(--sanguine-scale, 1)));
  transform-origin: 0 0;
  pointer-events: none;
}

.sanguine-cursor {
  position: absolute;
  top: -6px;
  left: -6px;
  box-sizing: border-box;
  width: 12px;
  height: 12px;
  border: 2px solid var(--sanguine-background);
  border-radius: 50%;
  background: var(--sanguine-white-ink);
  pointer-events: none;
}

.sanguine-cursor[data-color="red"] {
  background: var(--sanguine-red-ink);
}

/* Below and right of the cursor. Near an edge of the editor it moves to the other side. */
.sanguine-name {
  --right: calc(
    100cqw - var(--sanguine-left, 0px) - var(--sanguine-x) * var(--sanguine-scale, 1) * 1px
  );
  --below: calc(
    100cqh - var(--sanguine-top, 0px) - var(--sanguine-y) * var(--sanguine-scale, 1) * 1px
  );

  position: absolute;
  top: 0;
  left: 0;
  box-sizing: border-box;
  overflow: hidden;
  width: max-content;
  max-width: 160px;
  padding: 2px 8px;
  border: 1px solid var(--sanguine-line);
  border-radius: 8px;
  background: var(--sanguine-panel);
  color: var(--sanguine-text);
  font-size: 13px;
  text-overflow: ellipsis;
  white-space: nowrap;
  transform: translate(
    max(-100% - 10px, min(10px, var(--right) - 100% - 8px)),
    max(-100% - 10px, min(10px, var(--below) - 100% - 8px))
  );
}

.sanguine-tools,
.sanguine-view {
  position: absolute;
  z-index: 1;
  display: flex;
  box-sizing: border-box;
  padding: 6px;
  gap: 2px;
  border: 1px solid var(--sanguine-line);
  border-radius: 13px;
  background: var(--sanguine-panel);
}

.sanguine-tools {
  top: 50%;
  left: 24px;
  flex-direction: column;
  transform: translateY(-50%);
}

.sanguine-view {
  top: 24px;
  right: 24px;
  align-items: center;
}

:is(.sanguine-tools, .sanguine-view) > button {
  display: grid;
  place-items: center;
  box-sizing: border-box;
  min-width: 42px;
  height: 42px;
  padding: 0 4px;
  border: 0;
  border-radius: 8px;
  background: none;
  color: inherit;
  font: inherit;
  font-variant-numeric: tabular-nums;
  cursor: pointer;
}

:is(.sanguine-tools, .sanguine-view) > button:focus-visible {
  outline: 2px solid var(--sanguine-text);
  outline-offset: 1px;
}

:is(.sanguine-tools, .sanguine-view) > button:disabled {
  opacity: 0.42;
  cursor: default;
}

:is(.sanguine-tools, .sanguine-view) > button[aria-pressed="true"]:not(.sanguine-ink) {
  background: var(--sanguine-active);
  color: var(--sanguine-active-text);
}

:is(.sanguine-tools, .sanguine-view) > button > svg {
  width: 22px;
  height: 22px;
  fill: none;
  stroke: currentColor;
  stroke-width: 1.7;
  stroke-linecap: round;
  stroke-linejoin: round;
}

.sanguine-ink::before {
  content: "";
  box-sizing: border-box;
  width: 20px;
  height: 20px;
  border: 1px solid var(--sanguine-line);
  border-radius: 50%;
  background: var(--sanguine-white-ink);
}

.sanguine-ink[data-color="red"]::before {
  background: var(--sanguine-red-ink);
}

.sanguine-ink[aria-pressed="true"]::before {
  outline: 2px solid var(--sanguine-text);
  outline-offset: 2px;
}

.sanguine-notes {
  position: absolute;
  z-index: 1;
  top: 24px;
  left: 96px;
  display: flex;
  flex-direction: column;
  align-items: flex-start;
  gap: 8px;
  overflow: auto;
  max-width: min(360px, calc(100% - 420px));
  max-height: calc(100% - 48px);
  pointer-events: none;
}

.sanguine-status,
.sanguine-unsaved > * {
  box-sizing: border-box;
  margin: 0;
  padding: 8px 12px;
  border: 1px solid var(--sanguine-line);
  border-radius: 13px;
  background: var(--sanguine-panel);
  font-size: 13px;
}

.sanguine-status:empty {
  display: none;
}

.sanguine-unsaved {
  display: grid;
  gap: 8px;
  pointer-events: auto;
}

.sanguine-unsaved p {
  margin: 0;
}

.sanguine-unsaved button {
  min-height: 36px;
  margin: 8px 8px 0 0;
  padding: 0 12px;
  border: 1px solid var(--sanguine-line);
  border-radius: 8px;
  background: none;
  color: inherit;
  font: inherit;
  cursor: pointer;
}

.sanguine-unsaved button:focus-visible {
  outline: 2px solid var(--sanguine-text);
  outline-offset: 1px;
}

@container (max-width: 700px) or (max-height: 480px) {
  .sanguine-tools {
    top: auto;
    bottom: max(16px, env(safe-area-inset-bottom));
    left: 50%;
    flex-direction: row;
    width: calc(100% - 24px);
    max-width: 420px;
    transform: translateX(-50%);
  }

  .sanguine-tools > button {
    flex: 1 1 0;
    min-width: 0;
    padding: 0;
  }

  .sanguine-view {
    top: 12px;
    right: 12px;
  }

  .sanguine-notes {
    top: 76px;
    left: 12px;
    max-width: calc(100% - 24px);
    max-height: calc(100% - 164px);
  }
}
`;
