// Generated from proto/v1/sanguine.proto by tools/schema. Do not edit.

import { type Known, type Unknown, unknownIn } from "./read.ts";

const messages: ReadonlyMap<string, Known> = new Map<string, Known>([
  ["Nothing", {
    kinds: [],
    fields: new Map(),
  }],
  ["Value", {
    kinds: [{"name":"kind","fields":[1,2,3,4,5]}],
    fields: new Map([
      [1, {"name":"nothing","kind":"message","message":"Nothing"}],
      [2, {"name":"flag","kind":"flag"}],
      [3, {"name":"whole","kind":"signed"}],
      [4, {"name":"text","kind":"text"}],
      [5, {"name":"data","kind":"bytes"}],
    ]),
  }],
  ["Author", {
    kinds: [],
    fields: new Map([
      [1, {"name":"id","kind":"text"}],
    ]),
  }],
  ["Field", {
    kinds: [],
    fields: new Map([
      [1, {"name":"name","kind":"text"}],
      [2, {"name":"value","kind":"message","message":"Value"}],
    ]),
  }],
  ["StoredField", {
    kinds: [],
    fields: new Map([
      [1, {"name":"name","kind":"text"}],
      [2, {"name":"value","kind":"message","message":"Value"}],
      [3, {"name":"writer","kind":"message","message":"Author"}],
    ]),
  }],
  ["CanvasObject", {
    kinds: [],
    fields: new Map([
      [1, {"name":"id","kind":"text"}],
      [2, {"name":"type","kind":"text"}],
      [3, {"name":"fields","kind":"message","many":true,"message":"StoredField"}],
    ]),
  }],
  ["Create", {
    kinds: [],
    fields: new Map([
      [1, {"name":"objectId","kind":"text"}],
      [2, {"name":"type","kind":"text"}],
      [3, {"name":"fields","kind":"message","many":true,"message":"Field"}],
    ]),
  }],
  ["SetField", {
    kinds: [],
    fields: new Map([
      [1, {"name":"objectId","kind":"text"}],
      [2, {"name":"field","kind":"message","message":"Field"}],
    ]),
  }],
  ["Delete", {
    kinds: [],
    fields: new Map([
      [1, {"name":"objectId","kind":"text"}],
    ]),
  }],
  ["Change", {
    kinds: [{"name":"kind","fields":[1,2,3]}],
    fields: new Map([
      [1, {"name":"create","kind":"message","message":"Create"}],
      [2, {"name":"setField","kind":"message","message":"SetField"}],
      [3, {"name":"delete","kind":"message","message":"Delete"}],
    ]),
  }],
  ["Edit", {
    kinds: [],
    fields: new Map([
      [1, {"name":"clientId","kind":"text"}],
      [2, {"name":"number","kind":"unsigned"}],
      [3, {"name":"digest","kind":"bytes"}],
      [4, {"name":"changes","kind":"message","many":true,"message":"Change"}],
    ]),
  }],
  ["EditContent", {
    kinds: [],
    fields: new Map([
      [1, {"name":"changes","kind":"message","many":true,"message":"Change"}],
    ]),
  }],
  ["FieldSet", {
    kinds: [],
    fields: new Map([
      [1, {"name":"objectId","kind":"text"}],
      [2, {"name":"field","kind":"message","message":"Field"}],
      [3, {"name":"replaced","kind":"message","message":"Value"}],
      [4, {"name":"replacedWriter","kind":"message","message":"Author"}],
    ]),
  }],
  ["Deleted", {
    kinds: [],
    fields: new Map([
      [1, {"name":"object","kind":"message","message":"CanvasObject"}],
    ]),
  }],
  ["StoredChange", {
    kinds: [{"name":"kind","fields":[1,2,3]}],
    fields: new Map([
      [1, {"name":"created","kind":"message","message":"Create"}],
      [2, {"name":"fieldSet","kind":"message","message":"FieldSet"}],
      [3, {"name":"deleted","kind":"message","message":"Deleted"}],
    ]),
  }],
  ["Entry", {
    kinds: [],
    fields: new Map([
      [1, {"name":"format","kind":"unsigned"}],
      [2, {"name":"author","kind":"message","message":"Author"}],
      [3, {"name":"clientId","kind":"text"}],
      [4, {"name":"editNumber","kind":"unsigned"}],
      [5, {"name":"digest","kind":"bytes"}],
      [6, {"name":"changes","kind":"message","many":true,"message":"StoredChange"}],
    ]),
  }],
  ["Entries", {
    kinds: [],
    fields: new Map([
      [1, {"name":"after","kind":"unsigned"}],
      [2, {"name":"entries","kind":"bytes","many":true,"message":"Entry"}],
    ]),
  }],
  ["Saved", {
    kinds: [],
    fields: new Map([
      [1, {"name":"position","kind":"unsigned"}],
    ]),
  }],
  ["Forgotten", {
    kinds: [],
    fields: new Map(),
  }],
  ["Refused", {
    kinds: [],
    fields: new Map([
      [1, {"name":"reason","kind":"enum","values":[0,1,2,3,4,5,6,7,8,9,10,11,12,13]}],
    ]),
  }],
  ["Answer", {
    kinds: [{"name":"outcome","fields":[3,4,5]}],
    fields: new Map([
      [1, {"name":"clientId","kind":"text"}],
      [2, {"name":"editNumber","kind":"unsigned"}],
      [3, {"name":"saved","kind":"message","message":"Saved"}],
      [4, {"name":"refused","kind":"message","message":"Refused"}],
      [5, {"name":"forgotten","kind":"message","message":"Forgotten"}],
    ]),
  }],
  ["Proposal", {
    kinds: [],
    fields: new Map([
      [1, {"name":"author","kind":"message","message":"Author"}],
      [2, {"name":"oldestOpenEdit","kind":"unsigned"}],
      [3, {"name":"edit","kind":"message","message":"Edit"}],
    ]),
  }],
  ["Decide", {
    kinds: [],
    fields: new Map([
      [1, {"name":"proposals","kind":"message","many":true,"message":"Proposal"}],
    ]),
  }],
  ["Stored", {
    kinds: [],
    fields: new Map([
      [1, {"name":"head","kind":"unsigned"}],
    ]),
  }],
  ["Dropped", {
    kinds: [],
    fields: new Map([
      [1, {"name":"head","kind":"unsigned"}],
      [2, {"name":"reason","kind":"enum","values":[0,1,2,3]}],
    ]),
  }],
  ["ShowOpenEdits", {
    kinds: [],
    fields: new Map([
      [1, {"name":"proposals","kind":"message","many":true,"message":"Proposal"}],
    ]),
  }],
  ["Read", {
    kinds: [],
    fields: new Map([
      [1, {"name":"copy","kind":"enum","values":[0,1,2,3]}],
      [2, {"name":"page","kind":"unsigned"}],
    ]),
  }],
  ["CoreInput", {
    kinds: [{"name":"kind","fields":[1,2,3,4,5,6]}],
    fields: new Map([
      [1, {"name":"load","kind":"message","message":"Entries"}],
      [2, {"name":"decide","kind":"message","message":"Decide"}],
      [3, {"name":"stored","kind":"message","message":"Stored"}],
      [4, {"name":"dropped","kind":"message","message":"Dropped"}],
      [5, {"name":"preview","kind":"message","message":"ShowOpenEdits"}],
      [6, {"name":"read","kind":"message","message":"Read"}],
    ]),
  }],
  ["Done", {
    kinds: [],
    fields: new Map(),
  }],
  ["Batch", {
    kinds: [],
    fields: new Map([
      [1, {"name":"expectedHead","kind":"unsigned"}],
      [2, {"name":"entries","kind":"bytes","many":true,"message":"Entry"}],
    ]),
  }],
  ["Released", {
    kinds: [],
    fields: new Map([
      [1, {"name":"answers","kind":"message","many":true,"message":"Answer"}],
      [2, {"name":"toSend","kind":"message","message":"Entries"}],
    ]),
  }],
  ["SettledNumber", {
    kinds: [{"name":"outcome","fields":[3,4]}],
    fields: new Map([
      [1, {"name":"number","kind":"unsigned"}],
      [2, {"name":"digest","kind":"bytes"}],
      [3, {"name":"saved","kind":"message","message":"Saved"}],
      [4, {"name":"refused","kind":"message","message":"Refused"}],
    ]),
  }],
  ["ClientRecord", {
    kinds: [],
    fields: new Map([
      [1, {"name":"clientId","kind":"text"}],
      [2, {"name":"floor","kind":"unsigned"}],
      [3, {"name":"settled","kind":"message","many":true,"message":"SettledNumber"}],
    ]),
  }],
  ["View", {
    kinds: [],
    fields: new Map([
      [1, {"name":"head","kind":"unsigned"}],
      [2, {"name":"objects","kind":"message","many":true,"message":"CanvasObject"}],
      [3, {"name":"deletedIds","kind":"text","many":true}],
      [4, {"name":"clients","kind":"message","many":true,"message":"ClientRecord"}],
      [5, {"name":"more","kind":"flag"}],
    ]),
  }],
  ["Shown", {
    kinds: [],
    fields: new Map([
      [1, {"name":"objects","kind":"message","many":true,"message":"CanvasObject"}],
      [2, {"name":"more","kind":"flag"}],
    ]),
  }],
  ["CoreOutput", {
    kinds: [{"name":"kind","fields":[1,2,3,4,5,6]}],
    fields: new Map([
      [1, {"name":"done","kind":"message","message":"Done"}],
      [2, {"name":"toStore","kind":"message","message":"Batch"}],
      [3, {"name":"released","kind":"message","message":"Released"}],
      [4, {"name":"view","kind":"message","message":"View"}],
      [5, {"name":"shown","kind":"message","message":"Shown"}],
      [6, {"name":"fault","kind":"enum","values":[0,1,2,3,4,5,6,7]}],
    ]),
  }],
  ["Hello", {
    kinds: [],
    fields: new Map([
      [1, {"name":"protocol","kind":"unsigned"}],
      [2, {"name":"clientId","kind":"text"}],
      [3, {"name":"historyId","kind":"text"}],
      [4, {"name":"position","kind":"unsigned"}],
    ]),
  }],
  ["DragPreview", {
    kinds: [],
    fields: new Map([
      [1, {"name":"objectId","kind":"text"}],
      [2, {"name":"fields","kind":"message","many":true,"message":"Field"}],
    ]),
  }],
  ["ClientMessage", {
    kinds: [{"name":"kind","fields":[2,3,4]}],
    fields: new Map([
      [1, {"name":"oldestOpenEdit","kind":"unsigned"}],
      [2, {"name":"hello","kind":"message","message":"Hello"}],
      [3, {"name":"edit","kind":"message","message":"Edit"}],
      [4, {"name":"drag","kind":"message","message":"DragPreview"}],
    ]),
  }],
  ["Welcome", {
    kinds: [],
    fields: new Map([
      [1, {"name":"you","kind":"message","message":"Author"}],
      [2, {"name":"clientId","kind":"text"}],
      [3, {"name":"historyId","kind":"text"}],
      [4, {"name":"position","kind":"unsigned"}],
    ]),
  }],
  ["PeerDrag", {
    kinds: [],
    fields: new Map([
      [1, {"name":"author","kind":"message","message":"Author"}],
      [2, {"name":"clientId","kind":"text"}],
      [3, {"name":"drag","kind":"message","message":"DragPreview"}],
    ]),
  }],
  ["Reconnect", {
    kinds: [],
    fields: new Map([
      [1, {"name":"reason","kind":"enum","values":[0,1,2]}],
    ]),
  }],
  ["Compressed", {
    kinds: [],
    fields: new Map([
      [1, {"name":"size","kind":"unsigned"}],
      [2, {"name":"deflate","kind":"bytes","message":"ServerMessage","deflated":true}],
    ]),
  }],
  ["ServerMessage", {
    kinds: [{"name":"kind","fields":[1,2,3,4,5,6]}],
    fields: new Map([
      [1, {"name":"welcome","kind":"message","message":"Welcome"}],
      [2, {"name":"entries","kind":"message","message":"Entries"}],
      [3, {"name":"answer","kind":"message","message":"Answer"}],
      [4, {"name":"reconnect","kind":"message","message":"Reconnect"}],
      [5, {"name":"drag","kind":"message","message":"PeerDrag"}],
      [6, {"name":"compressed","kind":"message","message":"Compressed"}],
    ]),
  }],
]);

export type Root = "Edit" | "EditContent" | "Entry" | "CoreInput" | "CoreOutput" | "ClientMessage" | "ServerMessage";

/** Every field, kind and enum value in these bytes that the schema does not have. Only for tests. */
export const findUnknown = (root: Root, bytes: Uint8Array): ReadonlyArray<Unknown> =>
  unknownIn(messages, root, bytes);
