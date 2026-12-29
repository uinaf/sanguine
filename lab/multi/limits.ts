import {
  array,
  integer,
  maxLength,
  maxValue,
  minValue,
  nullable,
  number,
  object,
  picklist,
  pipe,
  regex,
  string,
  tuple,
  union,
  uuid,
} from "valibot";

export const sampleMs = 100;
export const staleMs = 3000;
export const retryMs = 500;
export const maxPoints = 128;
export const maxBytes = 8192;
export const maxPeers = 16;
export const maxSeeks = 2;
export const undoWaitMs = 5000;
export const maxGestures = 100;
export const maxUndoEntries = 512;
export const maxUndoBytes = 4 * 1024 * 1024;
export const maxReports = 256;
export const maxReportsPerVisitor = 8;
export const StrokeId = pipe(string(), regex(/^[a-f0-9]{32}$/u));
export const maxDrawings = 20;
export const maxDrawingsLength = 4096;
export const profileSeconds = 30 * 24 * 60 * 60;
export const shortProfileSeconds = 5;
export const profileCheckMs = 24 * 60 * 60 * 1000;
export const statusWaitMs = 5000;
const coordinate = pipe(number(), minValue(-1e6), maxValue(1e6));
const point = tuple([coordinate, coordinate]);

export const Sample = nullable(
  object({
    at: point,
    stroke: nullable(pipe(string(), uuid())),
    color: picklist(["white", "red"]),
    trail: pipe(array(point), maxLength(maxPoints)),
  }),
);

const connection = pipe(string(), uuid());
export const Writer = pipe(string(), regex(/^Visitor-[a-f0-9]{8}$/u));

export const Packet = object({ connection, elapsed: pipe(number(), minValue(0)), sample: Sample });

export const Delivery = union([
  object({ joined: connection }),
  object({
    ...Packet.entries,
    tab: connection,
    writer: Writer,
    sequence: pipe(number(), integer(), minValue(1)),
  }),
]);
