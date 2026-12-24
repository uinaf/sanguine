import { readFileSync } from "node:fs";
import { join, resolve } from "node:path";
import protobuf from "protobufjs";
import type { Schema } from "../src/model.ts";
import { type Protocol, readProtocols } from "../src/protocol.ts";

const root = resolve(import.meta.dirname, "../../..");
const { versions, internal } = await readProtocols(root);

const found = (protocol: Protocol | undefined): Protocol => {
  if (protocol === undefined) {
    throw new Error("a file of the protocol is gone");
  }

  return protocol;
};

const v1 = found(versions.find(({ version }) => version === "v1"));
const core = found(internal);

/** Only what peers send and store. */
export const protocol: Schema = v1.schema;

/** The protocol together with the internal messages of the core. */
export const schema: Schema = core.schema;

export const sources = [v1, core].map(({ source }) => readFileSync(join(root, source), "utf8"));

const other = new protobuf.Root();

for (const source of sources) {
  protobuf.parse(source, other);
}

/** The same message in another protobuf library. */
export const inOtherLibrary = (name: string): protobuf.Type => {
  const own = schema.messages.find((message) => message.name === name)?.from === undefined;

  return other.lookupType(`${own ? "sanguine.core" : "sanguine.v1"}.${name}`);
};
