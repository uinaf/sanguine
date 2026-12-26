/// <reference lib="webworker" />
import { play } from "./player.ts";

self.onmessage = async (event: MessageEvent<string>) => {
  try {
    const module = await WebAssembly.compileStreaming(fetch("/core.wasm"));
    const response = await fetch(event.data);

    if (!response.ok) {
      throw new Error(`the tape answered ${response.status}`);
    }

    const tape = new Uint8Array(await response.arrayBuffer());
    const start = performance.now();
    const result = await play(module, tape);

    self.postMessage({ ...result, seconds: (performance.now() - start) / 1000 });
  } catch (error) {
    self.postMessage({ failure: error instanceof Error ? error.message : String(error) });
  }
};
