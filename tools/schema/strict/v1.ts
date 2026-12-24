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
      [1, {"name":"nothing","wire":2,"message":"Nothing"}],
      [2, {"name":"flag","wire":0}],
      [3, {"name":"whole","wire":0}],
      [4, {"name":"text","wire":2}],
      [5, {"name":"data","wire":2}],
    ]),
  }],
  ["Author", {
    kinds: [],
    fields: new Map([
      [1, {"name":"id","wire":2}],
    ]),
  }],
  ["Field", {
    kinds: [],
    fields: new Map([
      [1, {"name":"name","wire":2}],
      [2, {"name":"value","wire":2,"message":"Value"}],
    ]),
  }],
  ["StoredField", {
    kinds: [],
    fields: new Map([
      [1, {"name":"name","wire":2}],
      [2, {"name":"value","wire":2,"message":"Value"}],
      [3, {"name":"writer","wire":2,"message":"Author"}],
    ]),
  }],
  ["CanvasObject", {
    kinds: [],
    fields: new Map([
      [1, {"name":"id","wire":2}],
      [2, {"name":"type","wire":2}],
      [3, {"name":"fields","wire":2,"many":true,"message":"StoredField"}],
    ]),
  }],
  ["Create", {
    kinds: [],
    fields: new Map([
      [1, {"name":"objectId","wire":2}],
      [2, {"name":"type","wire":2}],
      [3, {"name":"fields","wire":2,"many":true,"message":"Field"}],
    ]),
  }],
  ["SetField", {
    kinds: [],
    fields: new Map([
      [1, {"name":"objectId","wire":2}],
      [2, {"name":"field","wire":2,"message":"Field"}],
    ]),
  }],
  ["Delete", {
    kinds: [],
    fields: new Map([
      [1, {"name":"objectId","wire":2}],
    ]),
  }],
  ["Change", {
    kinds: [{"name":"kind","fields":[1,2,3]}],
    fields: new Map([
      [1, {"name":"create","wire":2,"message":"Create"}],
      [2, {"name":"setField","wire":2,"message":"SetField"}],
      [3, {"name":"delete","wire":2,"message":"Delete"}],
    ]),
  }],
  ["Edit", {
    kinds: [],
    fields: new Map([
      [1, {"name":"clientId","wire":2}],
      [2, {"name":"number","wire":0}],
      [3, {"name":"digest","wire":2}],
      [4, {"name":"changes","wire":2,"many":true,"message":"Change"}],
    ]),
  }],
  ["EditContent", {
    kinds: [],
    fields: new Map([
      [1, {"name":"changes","wire":2,"many":true,"message":"Change"}],
    ]),
  }],
  ["FieldSet", {
    kinds: [],
    fields: new Map([
      [1, {"name":"objectId","wire":2}],
      [2, {"name":"field","wire":2,"message":"Field"}],
      [3, {"name":"replaced","wire":2,"message":"Value"}],
      [4, {"name":"replacedWriter","wire":2,"message":"Author"}],
    ]),
  }],
  ["Deleted", {
    kinds: [],
    fields: new Map([
      [1, {"name":"object","wire":2,"message":"CanvasObject"}],
    ]),
  }],
  ["StoredChange", {
    kinds: [{"name":"kind","fields":[1,2,3]}],
    fields: new Map([
      [1, {"name":"created","wire":2,"message":"Create"}],
      [2, {"name":"fieldSet","wire":2,"message":"FieldSet"}],
      [3, {"name":"deleted","wire":2,"message":"Deleted"}],
    ]),
  }],
  ["Entry", {
    kinds: [],
    fields: new Map([
      [1, {"name":"format","wire":0}],
      [2, {"name":"author","wire":2,"message":"Author"}],
      [3, {"name":"clientId","wire":2}],
      [4, {"name":"editNumber","wire":0}],
      [5, {"name":"digest","wire":2}],
      [6, {"name":"changes","wire":2,"many":true,"message":"StoredChange"}],
    ]),
  }],
  ["Entries", {
    kinds: [],
    fields: new Map([
      [1, {"name":"after","wire":0}],
      [2, {"name":"entries","wire":2,"many":true,"message":"Entry"}],
    ]),
  }],
  ["Saved", {
    kinds: [],
    fields: new Map([
      [1, {"name":"position","wire":0}],
    ]),
  }],
  ["Forgotten", {
    kinds: [],
    fields: new Map(),
  }],
  ["Refused", {
    kinds: [],
    fields: new Map([
      [1, {"name":"reason","wire":0,"values":[0,1,2,3,4,5,6,7,8,9,10,11,12,13]}],
    ]),
  }],
  ["Answer", {
    kinds: [{"name":"outcome","fields":[3,4,5]}],
    fields: new Map([
      [1, {"name":"clientId","wire":2}],
      [2, {"name":"editNumber","wire":0}],
      [3, {"name":"saved","wire":2,"message":"Saved"}],
      [4, {"name":"refused","wire":2,"message":"Refused"}],
      [5, {"name":"forgotten","wire":2,"message":"Forgotten"}],
    ]),
  }],
  ["Proposal", {
    kinds: [],
    fields: new Map([
      [1, {"name":"author","wire":2,"message":"Author"}],
      [2, {"name":"oldestOpenEdit","wire":0}],
      [3, {"name":"edit","wire":2,"message":"Edit"}],
    ]),
  }],
  ["Decide", {
    kinds: [],
    fields: new Map([
      [1, {"name":"proposals","wire":2,"many":true,"message":"Proposal"}],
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
      [2, {"name":"reason","wire":0,"values":[0,1,2,3]}],
    ]),
  }],
  ["ShowOpenEdits", {
    kinds: [],
    fields: new Map([
      [1, {"name":"proposals","wire":2,"many":true,"message":"Proposal"}],
    ]),
  }],
  ["Read", {
    kinds: [],
    fields: new Map([
      [1, {"name":"copy","wire":0,"values":[0,1,2,3]}],
      [2, {"name":"page","wire":0}],
    ]),
  }],
  ["CoreInput", {
    kinds: [{"name":"kind","fields":[1,2,3,4,5,6]}],
    fields: new Map([
      [1, {"name":"load","wire":2,"message":"Entries"}],
      [2, {"name":"decide","wire":2,"message":"Decide"}],
      [3, {"name":"stored","wire":2,"message":"Stored"}],
      [4, {"name":"dropped","wire":2,"message":"Dropped"}],
      [5, {"name":"preview","wire":2,"message":"ShowOpenEdits"}],
      [6, {"name":"read","wire":2,"message":"Read"}],
    ]),
  }],
  ["Done", {
    kinds: [],
    fields: new Map(),
  }],
  ["Batch", {
    kinds: [],
    fields: new Map([
      [1, {"name":"expectedHead","wire":0}],
      [2, {"name":"entries","wire":2,"many":true,"message":"Entry"}],
    ]),
  }],
  ["Released", {
    kinds: [],
    fields: new Map([
      [1, {"name":"answers","wire":2,"many":true,"message":"Answer"}],
      [2, {"name":"toSend","wire":2,"message":"Entries"}],
    ]),
  }],
  ["SettledNumber", {
    kinds: [{"name":"outcome","fields":[3,4]}],
    fields: new Map([
      [1, {"name":"number","wire":0}],
      [2, {"name":"digest","wire":2}],
      [3, {"name":"saved","wire":2,"message":"Saved"}],
      [4, {"name":"refused","wire":2,"message":"Refused"}],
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
    ]),
  }],
  ["Shown", {
    kinds: [],
    fields: new Map([
      [1, {"name":"objects","wire":2,"many":true,"message":"CanvasObject"}],
      [2, {"name":"more","wire":0}],
    ]),
  }],
  ["CoreOutput", {
    kinds: [{"name":"kind","fields":[1,2,3,4,5,6]}],
    fields: new Map([
      [1, {"name":"done","wire":2,"message":"Done"}],
      [2, {"name":"toStore","wire":2,"message":"Batch"}],
      [3, {"name":"released","wire":2,"message":"Released"}],
      [4, {"name":"view","wire":2,"message":"View"}],
      [5, {"name":"shown","wire":2,"message":"Shown"}],
      [6, {"name":"fault","wire":0,"values":[0,1,2,3,4,5,6,7]}],
    ]),
  }],
  ["Hello", {
    kinds: [],
    fields: new Map([
      [1, {"name":"protocol","wire":0}],
      [2, {"name":"clientId","wire":2}],
      [3, {"name":"historyId","wire":2}],
      [4, {"name":"position","wire":0}],
    ]),
  }],
  ["DragPreview", {
    kinds: [],
    fields: new Map([
      [1, {"name":"objectId","wire":2}],
      [2, {"name":"fields","wire":2,"many":true,"message":"Field"}],
    ]),
  }],
  ["ClientMessage", {
    kinds: [{"name":"kind","fields":[2,3,4]}],
    fields: new Map([
      [1, {"name":"oldestOpenEdit","wire":0}],
      [2, {"name":"hello","wire":2,"message":"Hello"}],
      [3, {"name":"edit","wire":2,"message":"Edit"}],
      [4, {"name":"drag","wire":2,"message":"DragPreview"}],
    ]),
  }],
  ["Welcome", {
    kinds: [],
    fields: new Map([
      [1, {"name":"you","wire":2,"message":"Author"}],
      [2, {"name":"clientId","wire":2}],
      [3, {"name":"historyId","wire":2}],
      [4, {"name":"position","wire":0}],
    ]),
  }],
  ["PeerDrag", {
    kinds: [],
    fields: new Map([
      [1, {"name":"author","wire":2,"message":"Author"}],
      [2, {"name":"clientId","wire":2}],
      [3, {"name":"drag","wire":2,"message":"DragPreview"}],
    ]),
  }],
  ["Reconnect", {
    kinds: [],
    fields: new Map([
      [1, {"name":"reason","wire":0,"values":[0,1,2]}],
    ]),
  }],
  ["Compressed", {
    kinds: [],
    fields: new Map([
      [1, {"name":"size","wire":0}],
      [2, {"name":"deflate","wire":2,"message":"ServerMessage","deflated":true}],
    ]),
  }],
  ["ServerMessage", {
    kinds: [{"name":"kind","fields":[1,2,3,4,5,6]}],
    fields: new Map([
      [1, {"name":"welcome","wire":2,"message":"Welcome"}],
      [2, {"name":"entries","wire":2,"message":"Entries"}],
      [3, {"name":"answer","wire":2,"message":"Answer"}],
      [4, {"name":"reconnect","wire":2,"message":"Reconnect"}],
      [5, {"name":"drag","wire":2,"message":"PeerDrag"}],
      [6, {"name":"compressed","wire":2,"message":"Compressed"}],
    ]),
  }],
]);

export type Root = "Edit" | "EditContent" | "Entry" | "CoreInput" | "CoreOutput" | "ClientMessage" | "ServerMessage";

/** Every field, kind and enum value in these bytes that the schema does not have. Only for tests. */
export const findUnknown = (root: Root, bytes: Uint8Array): ReadonlyArray<Unknown> =>
  unknownIn(messages, root, bytes);
