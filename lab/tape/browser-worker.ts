/// <reference lib="webworker" />
import { play } from "./player.ts";

const modulePromise = WebAssembly.compileStreaming(fetch("/core.wasm"));

self.onmessage = async (event: MessageEvent<string>) => {
  try {
    const module = await modulePromise;
    const response = await fetch(event.data);

    if (!response.ok) {
      throw new Error(`the tape answered ${response.status}`);
    }

    const tape = new Uint8Array(await response.arrayBuffer());
    const start = performance.now();
    const result = await play(module, tape);

    self.postMessage({ ...result, seconds: (performance.now() - start) / 1000 });
  } catch (error) {
    self.postMessage({
      stories: 0,
      sentEdits: 0,
      steps: 0,
      seconds: 0,
      wrong: {
        seed: 0,
        core: 0,
        step: 0,
        why: error instanceof Error ? error.message : String(error),
      },
    });
  }
};
