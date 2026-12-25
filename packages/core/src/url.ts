/**
 * Where `core.wasm` stands beside this file. Bundlers look for exactly this text, and it also works
 * in Node and on a page without a bundler.
 */
export const coreUrl = new URL("../core.wasm", import.meta.url);
