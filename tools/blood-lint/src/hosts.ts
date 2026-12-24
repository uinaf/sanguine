/**
 * The packages that connect the core to a host, from the root of the repository. `core-pure` does not
 * hold for them, so each name here is a decision. Such a package must give symbols to its host with
 * `ffi`, and no other package may depend on it.
 */
export const hosts: Array<string> = ["blood/schema-check", "blood/wasm"];
