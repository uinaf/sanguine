import type { FieldType, Message, Schema } from "../src/model.ts";
import { slotsOf } from "../src/layout.ts";
import { messageOf } from "./values.ts";

const TEXT_SIZES = [
  24, 56, 64, 96, 128, 192, 256, 384, 512, 768, 1024, 1536, 2048, 3072, 4096,
] as const;

const roomOfText = (length: number): number =>
  TEXT_SIZES.find((size) => size >= length) ?? 2 ** Math.ceil(Math.log2(length));

const block = (bytes: number): number => Math.ceil((bytes + 16) / 16) * 16;

const ofText = (length: number): number => (length < 24 ? 0 : block(roomOfText(length)));

const ofBytes = (length: number): number => (length === 0 ? 0 : block(length));

const above = (size: (length: number) => number, min: number): number => {
  let most = 0;

  for (let length = min; length < 9000; length += 1) {
    most = Math.max(most, size(length) - 2 * length);
  }

  return most;
};

const SMALLEST_UNKNOWN = 2;

/**
 * The most that a message can take above twice its bytes and `perItem` for each item in it, if no
 * block that a growing list gave back were ever used again. The sizes of blocks are those of
 * `std/rt/buf.blood` and `compiler/llvm/runtime/freestanding.blood` in Blood 0.0.28. A block
 * has 8 bytes for the allocator and 8 that guard its end, and only a text gets room to grow.
 */
export const spareOf = (
  schema: Schema,
  root: Message,
  perItem: number,
  sizeOf: (message: string) => number,
): number => {
  const forUnknown = root.dropsUnknown ? 0 : above(ofBytes, SMALLEST_UNKNOWN);

  const inline = (type: FieldType): number => {
    switch (type.kind) {
      case "text":
        return above(ofText, type.minBytes);
      case "bytes":
        return above(ofBytes, type.minBytes);
      case "message":
        return inMessage(messageOf(schema, type.name));
      case "flag":
      case "unsigned":
      case "signed":
      case "enum":
        return 0;
    }
  };

  const inList = (type: FieldType, maxCount: number): number => {
    const record = type.kind === "message" ? sizeOf(type.name) : 24;
    const item = inline(type) - perItem;
    let room = 0;
    let taken = 0;
    let most = 0;

    while (room < maxCount) {
      const count = room + 1;
      room = Math.max(4, 2 * room);
      taken += block(room * record);
      most = Math.max(most, taken + count * item);
    }

    return most;
  };

  const inMessage = (message: Message): number =>
    slotsOf(message).reduce((sum, slot) => {
      if (slot.kind === "oneof") {
        return sum + Math.max(...slot.members.map(({ type }) => inline(type)));
      }

      const { type, maxCount } = slot.field;

      return sum + (maxCount === undefined ? inline(type) : inList(type, maxCount));
    }, forUnknown);

  return inMessage(root);
};
