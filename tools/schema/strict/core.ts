// Generated from proto/internal/core.proto by tools/schema. Do not edit.

import { type Known, type Unknown, unknownIn } from "./read.ts";
import { messages as v1 } from "./v1.ts";

export const messages: ReadonlyMap<string, Known> = new Map<string, Known>([
  ...v1,
  ["Proposal", {
    kinds: [],
    fields: new Map([
      [1, {"name":"sender","wire":2,"message":"Sender"}],
      [2, {"name":"oldestOpenEdit","wire":0}],
      [3, {"name":"edit","wire":2,"message":"Edit"}],
      [4, {"name":"can","wire":2,"message":"Rights"}],
      [5, {"name":"passPosition","wire":0}],
    ]),
  }],
  ["OpenEdit", {
    kinds: [],
    fields: new Map([
      [1, {"name":"sender","wire":2,"message":"Sender"}],
      [2, {"name":"oldestOpenEdit","wire":0}],
      [3, {"name":"edit","wire":2,"message":"Edit"}],
    ]),
  }],
  ["Decide", {
    kinds: [],
    fields: new Map([
      [1, {"name":"proposals","wire":2,"many":true,"message":"Proposal"}],
      [2, {"name":"savedAt","wire":0}],
      [3, {"name":"heldIds","wire":2,"many":true}],
    ]),
  }],
  ["EndAccess", {
    kinds: [],
    fields: new Map([
      [1, {"name":"personId","wire":2}],
      [2, {"name":"endsRuns","wire":0}],
      [3, {"name":"requestId","wire":2}],
      [4, {"name":"by","wire":2}],
      [5, {"name":"savedAt","wire":0}],
    ]),
  }],
  ["ForgetClients", {
    kinds: [],
    fields: new Map([
      [1, {"name":"savedAt","wire":0}],
    ]),
  }],
  ["Stored", {
    kinds: [],
    fields: new Map([
      [1, {"name":"head","wire":0}],
    ]),
  }],
  ["Dropped", {
    kinds: [],
    fields: new Map([
      [1, {"name":"head","wire":0}],
      [2, {"name":"reason","wire":0,"values":[0,1,2]}],
    ]),
  }],
  ["ShowOpenEdits", {
    kinds: [],
    fields: new Map([
      [1, {"name":"proposals","wire":2,"many":true,"message":"OpenEdit"}],
    ]),
  }],
  ["Read", {
    kinds: [],
    fields: new Map([
      [1, {"name":"copy","wire":0,"values":[0,1,2,3]}],
      [2, {"name":"page","wire":0}],
    ]),
  }],
  ["ReadChanges", {
    kinds: [],
    fields: new Map([
      [1, {"name":"after","wire":0}],
      [2, {"name":"page","wire":0}],
    ]),
  }],
  ["ReadAccessEnds", {
    kinds: [],
    fields: new Map([
      [1, {"name":"page","wire":0}],
    ]),
  }],
  ["ReadSnapshot", {
    kinds: [],
    fields: new Map([
      [1, {"name":"part","wire":0}],
    ]),
  }],
  ["StopSnapshot", {
    kinds: [],
    fields: new Map(),
  }],
  ["LoadPart", {
    kinds: [],
    fields: new Map([
      [1, {"name":"part","wire":2,"message":"SnapshotPart"}],
    ]),
  }],
  ["ComparePart", {
    kinds: [],
    fields: new Map([
      [1, {"name":"part","wire":2,"message":"SnapshotPart"}],
    ]),
  }],
  ["CoreInput", {
    kinds: [{"name":"kind","fields":[1,2,3,4,5,6,7,8,9,10,11,12,13,14]}],
    fields: new Map([
      [1, {"name":"load","wire":2,"message":"Entries"}],
      [2, {"name":"decide","wire":2,"message":"Decide"}],
      [3, {"name":"stored","wire":2,"message":"Stored"}],
      [4, {"name":"dropped","wire":2,"message":"Dropped"}],
      [5, {"name":"preview","wire":2,"message":"ShowOpenEdits"}],
      [6, {"name":"read","wire":2,"message":"Read"}],
      [7, {"name":"changes","wire":2,"message":"ReadChanges"}],
      [8, {"name":"snapshot","wire":2,"message":"ReadSnapshot"}],
      [9, {"name":"stopSnapshot","wire":2,"message":"StopSnapshot"}],
      [10, {"name":"loadPart","wire":2,"message":"LoadPart"}],
      [11, {"name":"comparePart","wire":2,"message":"ComparePart"}],
      [12, {"name":"endAccess","wire":2,"message":"EndAccess"}],
      [13, {"name":"accessEnds","wire":2,"message":"ReadAccessEnds"}],
      [14, {"name":"forgetClients","wire":2,"message":"ForgetClients"}],
    ]),
  }],
  ["Done", {
    kinds: [],
    fields: new Map(),
  }],
  ["Decided", {
    kinds: [],
    fields: new Map([
      [1, {"name":"clientId","wire":2}],
      [2, {"name":"editNumber","wire":0}],
      [3, {"name":"position","wire":0}],
    ]),
  }],
  ["Batch", {
    kinds: [],
    fields: new Map([
      [1, {"name":"expectedHead","wire":0}],
      [2, {"name":"entries","wire":2,"many":true,"message":"Entry"}],
      [3, {"name":"decided","wire":2,"many":true,"message":"Decided"}],
    ]),
  }],
  ["Released", {
    kinds: [],
    fields: new Map([
      [1, {"name":"answers","wire":2,"many":true,"message":"Answer"}],
      [2, {"name":"toSend","wire":2,"message":"Entries"}],
    ]),
  }],
  ["Known", {
    kinds: [],
    fields: new Map([
      [1, {"name":"answers","wire":2,"many":true,"message":"Answer"}],
    ]),
  }],
  ["SettledNumber", {
    kinds: [{"name":"outcome","fields":[3,4,5]}],
    fields: new Map([
      [1, {"name":"number","wire":0}],
      [2, {"name":"digest","wire":2}],
      [3, {"name":"saved","wire":2,"message":"Saved"}],
      [4, {"name":"refused","wire":2,"message":"Refused"}],
      [5, {"name":"undone","wire":2,"message":"Undone"}],
    ]),
  }],
  ["ClientRecord", {
    kinds: [],
    fields: new Map([
      [1, {"name":"clientId","wire":2}],
      [2, {"name":"floor","wire":0}],
      [3, {"name":"settled","wire":2,"many":true,"message":"SettledNumber"}],
    ]),
  }],
  ["View", {
    kinds: [],
    fields: new Map([
      [1, {"name":"head","wire":0}],
      [2, {"name":"objects","wire":2,"many":true,"message":"CanvasObject"}],
      [3, {"name":"deletedIds","wire":2,"many":true}],
      [4, {"name":"clients","wire":2,"many":true,"message":"ClientRecord"}],
      [5, {"name":"more","wire":0}],
      [6, {"name":"writers","wire":2,"many":true,"message":"Author"}],
    ]),
  }],
  ["Shown", {
    kinds: [],
    fields: new Map([
      [1, {"name":"objects","wire":2,"many":true,"message":"CanvasObject"}],
      [2, {"name":"more","wire":0}],
      [3, {"name":"writers","wire":2,"many":true,"message":"Author"}],
    ]),
  }],
  ["Changes", {
    kinds: [],
    fields: new Map([
      [1, {"name":"number","wire":0}],
      [2, {"name":"whole","wire":0}],
      [3, {"name":"objects","wire":2,"many":true,"message":"CanvasObject"}],
      [4, {"name":"removedIds","wire":2,"many":true}],
      [5, {"name":"more","wire":0}],
      [6, {"name":"writers","wire":2,"many":true,"message":"Author"}],
    ]),
  }],
  ["Part", {
    kinds: [],
    fields: new Map([
      [1, {"name":"part","wire":2,"message":"SnapshotPart"}],
      [2, {"name":"more","wire":0}],
    ]),
  }],
  ["Compared", {
    kinds: [],
    fields: new Map([
      [1, {"name":"equal","wire":0}],
      [2, {"name":"more","wire":0}],
    ]),
  }],
  ["AccessEnds", {
    kinds: [],
    fields: new Map([
      [1, {"name":"ends","wire":2,"many":true,"message":"AccessEnd"}],
      [2, {"name":"more","wire":0}],
    ]),
  }],
  ["CoreOutput", {
    kinds: [{"name":"kind","fields":[1,2,3,4,5,6,7,8,9,10,11]}],
    fields: new Map([
      [1, {"name":"done","wire":2,"message":"Done"}],
      [2, {"name":"toStore","wire":2,"message":"Batch"}],
      [3, {"name":"released","wire":2,"message":"Released"}],
      [4, {"name":"view","wire":2,"message":"View"}],
      [5, {"name":"shown","wire":2,"message":"Shown"}],
      [6, {"name":"fault","wire":0,"values":[0,1,2,3,4,5,6,7,8,9,10]}],
      [7, {"name":"known","wire":2,"message":"Known"}],
      [8, {"name":"changes","wire":2,"message":"Changes"}],
      [9, {"name":"part","wire":2,"message":"Part"}],
      [10, {"name":"compared","wire":2,"message":"Compared"}],
      [11, {"name":"accessEnds","wire":2,"message":"AccessEnds"}],
    ]),
  }],
]);

export type Root = "Edit" | "EditContent" | "Entry" | "SnapshotPart" | "ClientMessage" | "ServerMessage" | "CoreInput" | "CoreOutput";

/** Every field, kind and enum value in these bytes that the schema does not have. Only for tests. */
export const findUnknown = (root: Root, bytes: Uint8Array): ReadonlyArray<Unknown> =>
  unknownIn(messages, root, bytes);
