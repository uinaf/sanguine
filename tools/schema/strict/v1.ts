// Generated from proto/v1/sanguine.proto by tools/schema. Do not edit.

import { type Known, type Unknown, unknownIn } from "./read.ts";

export const messages: ReadonlyMap<string, Known> = new Map<string, Known>([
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
      [2, {"name":"agent","wire":2,"message":"Agent"}],
    ]),
  }],
  ["Agent", {
    kinds: [],
    fields: new Map([
      [1, {"name":"run","wire":0}],
      [2, {"name":"personId","wire":2}],
    ]),
  }],
  ["Sender", {
    kinds: [],
    fields: new Map([
      [1, {"name":"id","wire":2}],
      [2, {"name":"agent","wire":2,"message":"SenderAgent"}],
    ]),
  }],
  ["SenderAgent", {
    kinds: [],
    fields: new Map([
      [1, {"name":"personId","wire":2}],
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
      [3, {"name":"writer","wire":0}],
    ]),
  }],
  ["Place", {
    kinds: [],
    fields: new Map([
      [1, {"name":"parentId","wire":2}],
      [2, {"name":"order","wire":2}],
    ]),
  }],
  ["Point", {
    kinds: [],
    fields: new Map([
      [1, {"name":"x","wire":0}],
      [2, {"name":"y","wire":0}],
    ]),
  }],
  ["CanvasObject", {
    kinds: [],
    fields: new Map([
      [1, {"name":"id","wire":2}],
      [2, {"name":"type","wire":2}],
      [3, {"name":"fields","wire":2,"many":true,"message":"StoredField"}],
      [4, {"name":"place","wire":2,"message":"Place"}],
      [5, {"name":"placeWriter","wire":0}],
      [6, {"name":"point","wire":2,"message":"Point"}],
      [7, {"name":"pointWriter","wire":0}],
    ]),
  }],
  ["Create", {
    kinds: [],
    fields: new Map([
      [1, {"name":"objectId","wire":2}],
      [2, {"name":"type","wire":2}],
      [3, {"name":"fields","wire":2,"many":true,"message":"Field"}],
      [4, {"name":"place","wire":2,"message":"Place"}],
      [5, {"name":"point","wire":2,"message":"Point"}],
    ]),
  }],
  ["SetField", {
    kinds: [],
    fields: new Map([
      [1, {"name":"objectId","wire":2}],
      [2, {"name":"field","wire":2,"message":"Field"}],
      [3, {"name":"type","wire":2}],
    ]),
  }],
  ["Delete", {
    kinds: [],
    fields: new Map([
      [1, {"name":"objectId","wire":2}],
      [2, {"name":"from","wire":2,"message":"From"}],
      [3, {"name":"type","wire":2}],
    ]),
  }],
  ["From", {
    kinds: [],
    fields: new Map([
      [1, {"name":"parentId","wire":2}],
    ]),
  }],
  ["SetPoint", {
    kinds: [],
    fields: new Map([
      [1, {"name":"objectId","wire":2}],
      [2, {"name":"from","wire":2,"message":"From"}],
      [3, {"name":"point","wire":2,"message":"Point"}],
      [4, {"name":"type","wire":2}],
    ]),
  }],
  ["SetOrder", {
    kinds: [],
    fields: new Map([
      [1, {"name":"objectId","wire":2}],
      [2, {"name":"from","wire":2,"message":"From"}],
      [3, {"name":"order","wire":2}],
      [4, {"name":"type","wire":2}],
    ]),
  }],
  ["Move", {
    kinds: [],
    fields: new Map([
      [1, {"name":"objectId","wire":2}],
      [2, {"name":"from","wire":2,"message":"From"}],
      [3, {"name":"place","wire":2,"message":"Place"}],
      [4, {"name":"point","wire":2,"message":"Point"}],
      [5, {"name":"type","wire":2}],
    ]),
  }],
  ["Change", {
    kinds: [{"name":"kind","fields":[1,2,3,4,5,6]}],
    fields: new Map([
      [1, {"name":"create","wire":2,"message":"Create"}],
      [2, {"name":"setField","wire":2,"message":"SetField"}],
      [3, {"name":"delete","wire":2,"message":"Delete"}],
      [4, {"name":"move","wire":2,"message":"Move"}],
      [5, {"name":"setPoint","wire":2,"message":"SetPoint"}],
      [6, {"name":"setOrder","wire":2,"message":"SetOrder"}],
      [15, {"name":"seenUpTo","wire":0}],
    ]),
  }],
  ["StartRun", {
    kinds: [],
    fields: new Map([
      [1, {"name":"name","wire":2}],
      [2, {"name":"plannedObjects","wire":0}],
    ]),
  }],
  ["EndRun", {
    kinds: [],
    fields: new Map([
      [1, {"name":"run","wire":0}],
      [2, {"name":"reason","wire":0,"values":[0,1,2,3]}],
    ]),
  }],
  ["UndoRun", {
    kinds: [],
    fields: new Map([
      [1, {"name":"run","wire":0}],
    ]),
  }],
  ["RunRequest", {
    kinds: [{"name":"kind","fields":[1,2,3]}],
    fields: new Map([
      [1, {"name":"startRun","wire":2,"message":"StartRun"}],
      [2, {"name":"endRun","wire":2,"message":"EndRun"}],
      [3, {"name":"undoRun","wire":2,"message":"UndoRun"}],
    ]),
  }],
  ["Edit", {
    kinds: [],
    fields: new Map([
      [1, {"name":"clientId","wire":2}],
      [2, {"name":"number","wire":0}],
      [3, {"name":"digest","wire":2}],
      [4, {"name":"changes","wire":2,"many":true,"message":"Change"}],
      [5, {"name":"run","wire":0}],
      [6, {"name":"request","wire":2,"message":"RunRequest"}],
      [7, {"name":"countsIn","wire":2}],
      [8, {"name":"madeIn","wire":2}],
      [9, {"name":"madeAt","wire":0}],
      [10, {"name":"random","wire":2}],
    ]),
  }],
  ["EditContent", {
    kinds: [],
    fields: new Map([
      [1, {"name":"changes","wire":2,"many":true,"message":"Change"}],
      [2, {"name":"madeIn","wire":2}],
      [3, {"name":"madeAt","wire":0}],
      [4, {"name":"random","wire":2}],
      [5, {"name":"run","wire":0}],
      [6, {"name":"request","wire":2,"message":"RunRequest"}],
      [7, {"name":"countsIn","wire":2}],
    ]),
  }],
  ["FieldSet", {
    kinds: [],
    fields: new Map([
      [1, {"name":"objectId","wire":2}],
      [2, {"name":"field","wire":2,"message":"Field"}],
      [3, {"name":"replaced","wire":2,"message":"Value"}],
      [4, {"name":"replacedWriter","wire":0}],
    ]),
  }],
  ["PointSet", {
    kinds: [],
    fields: new Map([
      [1, {"name":"objectId","wire":2}],
      [2, {"name":"point","wire":2,"message":"Point"}],
      [3, {"name":"replaced","wire":2,"message":"Point"}],
      [4, {"name":"replacedWriter","wire":0}],
    ]),
  }],
  ["OrderSet", {
    kinds: [],
    fields: new Map([
      [1, {"name":"objectId","wire":2}],
      [2, {"name":"order","wire":2}],
      [3, {"name":"replaced","wire":2}],
      [4, {"name":"replacedWriter","wire":0}],
    ]),
  }],
  ["Moved", {
    kinds: [],
    fields: new Map([
      [1, {"name":"objectId","wire":2}],
      [2, {"name":"place","wire":2,"message":"Place"}],
      [3, {"name":"point","wire":2,"message":"Point"}],
      [4, {"name":"replacedPlace","wire":2,"message":"Place"}],
      [5, {"name":"replacedPlaceWriter","wire":0}],
      [6, {"name":"replacedPoint","wire":2,"message":"Point"}],
      [7, {"name":"replacedPointWriter","wire":0}],
    ]),
  }],
  ["Ancestor", {
    kinds: [],
    fields: new Map([
      [1, {"name":"id","wire":2}],
      [2, {"name":"point","wire":2,"message":"Point"}],
    ]),
  }],
  ["Deleted", {
    kinds: [],
    fields: new Map([
      [1, {"name":"object","wire":2,"message":"CanvasObject"}],
      [2, {"name":"ancestors","wire":2,"many":true,"message":"Ancestor"}],
    ]),
  }],
  ["StoredChange", {
    kinds: [{"name":"kind","fields":[1,2,3,4,5,6]}],
    fields: new Map([
      [1, {"name":"created","wire":2,"message":"Create"}],
      [2, {"name":"fieldSet","wire":2,"message":"FieldSet"}],
      [3, {"name":"deleted","wire":2,"message":"Deleted"}],
      [4, {"name":"moved","wire":2,"message":"Moved"}],
      [5, {"name":"pointSet","wire":2,"message":"PointSet"}],
      [6, {"name":"orderSet","wire":2,"message":"OrderSet"}],
    ]),
  }],
  ["Entry", {
    kinds: [{"name":"kind","fields":[4,5,6,7,8,9]}],
    fields: new Map([
      [1, {"name":"format","wire":0}],
      [2, {"name":"writers","wire":2,"many":true,"message":"Author"}],
      [3, {"name":"savedAt","wire":0}],
      [4, {"name":"edit","wire":2,"message":"SavedEdit"}],
      [5, {"name":"runStarted","wire":2,"message":"RunStarted"}],
      [6, {"name":"runEnded","wire":2,"message":"RunEnded"}],
      [7, {"name":"undo","wire":2,"message":"Undo"}],
      [8, {"name":"accessEnded","wire":2,"message":"AccessEnded"}],
      [9, {"name":"clientsForgotten","wire":2,"message":"ClientsForgotten"}],
    ]),
  }],
  ["SavedEdit", {
    kinds: [],
    fields: new Map([
      [1, {"name":"clientId","wire":2}],
      [2, {"name":"number","wire":0}],
      [3, {"name":"digest","wire":2}],
      [4, {"name":"changes","wire":2,"many":true,"message":"StoredChange"}],
      [5, {"name":"oldestOpenEdit","wire":0}],
    ]),
  }],
  ["RunStarted", {
    kinds: [],
    fields: new Map([
      [1, {"name":"clientId","wire":2}],
      [2, {"name":"number","wire":0}],
      [3, {"name":"digest","wire":2}],
      [4, {"name":"name","wire":2}],
      [5, {"name":"oldestOpenEdit","wire":0}],
      [7, {"name":"plannedObjects","wire":0}],
    ]),
  }],
  ["RunEnded", {
    kinds: [],
    fields: new Map([
      [1, {"name":"clientId","wire":2}],
      [2, {"name":"number","wire":0}],
      [3, {"name":"digest","wire":2}],
      [4, {"name":"run","wire":0}],
      [5, {"name":"oldestOpenEdit","wire":0}],
      [7, {"name":"reason","wire":0,"values":[0,1,2,3]}],
    ]),
  }],
  ["FieldBack", {
    kinds: [],
    fields: new Map([
      [1, {"name":"name","wire":2}],
      [2, {"name":"value","wire":2,"message":"Value"}],
      [3, {"name":"writer","wire":0}],
    ]),
  }],
  ["Kept", {
    kinds: [],
    fields: new Map([
      [1, {"name":"field","wire":2}],
      [2, {"name":"reason","wire":0,"values":[0,1,2,3,4,5,6]}],
      [3, {"name":"writer","wire":0}],
    ]),
  }],
  ["UndoneObject", {
    kinds: [],
    fields: new Map([
      [1, {"name":"objectId","wire":2}],
      [2, {"name":"back","wire":2,"many":true,"message":"FieldBack"}],
      [3, {"name":"keptFields","wire":2,"many":true,"message":"Kept"}],
      [4, {"name":"place","wire":2,"message":"Place"}],
      [5, {"name":"placeStays","wire":0,"values":[0,1,2,3,4,5,6]}],
      [6, {"name":"placeWriter","wire":0}],
      [7, {"name":"point","wire":2,"message":"Point"}],
      [8, {"name":"pointStays","wire":0,"values":[0,1,2,3,4,5,6]}],
      [9, {"name":"pointWriter","wire":0}],
      [10, {"name":"objectStays","wire":0,"values":[0,1,2,3,4,5,6]}],
      [11, {"name":"objectWriter","wire":0}],
      [12, {"name":"removed","wire":0}],
    ]),
  }],
  ["Returned", {
    kinds: [],
    fields: new Map([
      [1, {"name":"object","wire":2,"message":"CanvasObject"}],
      [2, {"name":"elsewhere","wire":0}],
      [3, {"name":"clamped","wire":0}],
    ]),
  }],
  ["Undo", {
    kinds: [],
    fields: new Map([
      [1, {"name":"clientId","wire":2}],
      [2, {"name":"number","wire":0}],
      [3, {"name":"digest","wire":2}],
      [4, {"name":"run","wire":0}],
      [5, {"name":"oldestOpenEdit","wire":0}],
      [7, {"name":"objects","wire":2,"many":true,"message":"UndoneObject"}],
      [8, {"name":"returned","wire":2,"many":true,"message":"Returned"}],
    ]),
  }],
  ["AccessEnded", {
    kinds: [],
    fields: new Map([
      [1, {"name":"personId","wire":2}],
      [2, {"name":"endsRuns","wire":0}],
      [3, {"name":"requestId","wire":2}],
      [4, {"name":"by","wire":2}],
    ]),
  }],
  ["ClientsForgotten", {
    kinds: [],
    fields: new Map([
      [1, {"name":"upTo","wire":0}],
    ]),
  }],
  ["Entries", {
    kinds: [],
    fields: new Map([
      [1, {"name":"after","wire":0}],
      [2, {"name":"entries","wire":2,"many":true,"message":"Entry"}],
    ]),
  }],
  ["SnapshotField", {
    kinds: [],
    fields: new Map([
      [1, {"name":"name","wire":2}],
      [2, {"name":"value","wire":2,"message":"Value"}],
      [3, {"name":"writer","wire":0}],
      [4, {"name":"position","wire":0}],
    ]),
  }],
  ["SnapshotObject", {
    kinds: [],
    fields: new Map([
      [1, {"name":"id","wire":2}],
      [2, {"name":"type","wire":2}],
      [3, {"name":"fields","wire":2,"many":true,"message":"SnapshotField"}],
      [4, {"name":"gonePosition","wire":0}],
      [5, {"name":"place","wire":2,"message":"Place"}],
      [6, {"name":"placeWriter","wire":0}],
      [7, {"name":"placePosition","wire":0}],
      [8, {"name":"point","wire":2,"message":"Point"}],
      [9, {"name":"pointWriter","wire":0}],
      [10, {"name":"pointPosition","wire":0}],
    ]),
  }],
  ["SavedNumber", {
    kinds: [],
    fields: new Map([
      [1, {"name":"number","wire":0}],
      [2, {"name":"digest","wire":2}],
      [3, {"name":"position","wire":0}],
    ]),
  }],
  ["SnapshotClient", {
    kinds: [],
    fields: new Map([
      [1, {"name":"clientId","wire":2}],
      [2, {"name":"floor","wire":0}],
      [3, {"name":"saved","wire":2,"many":true,"message":"SavedNumber"}],
      [4, {"name":"lastSavedAt","wire":0}],
    ]),
  }],
  ["EarlierField", {
    kinds: [],
    fields: new Map([
      [1, {"name":"name","wire":2}],
      [2, {"name":"value","wire":2,"message":"Value"}],
      [3, {"name":"writer","wire":0}],
    ]),
  }],
  ["EarlierMove", {
    kinds: [],
    fields: new Map([
      [1, {"name":"place","wire":2,"message":"Place"}],
      [2, {"name":"placeWriter","wire":0}],
      [3, {"name":"point","wire":2,"message":"Point"}],
      [4, {"name":"pointWriter","wire":0}],
      [5, {"name":"movedAt","wire":0}],
      [6, {"name":"movedChange","wire":0}],
    ]),
  }],
  ["EarlierOrder", {
    kinds: [],
    fields: new Map([
      [1, {"name":"order","wire":2}],
      [2, {"name":"writer","wire":0}],
    ]),
  }],
  ["EarlierPoint", {
    kinds: [],
    fields: new Map([
      [1, {"name":"point","wire":2,"message":"Point"}],
      [2, {"name":"writer","wire":0}],
    ]),
  }],
  ["Made", {
    kinds: [],
    fields: new Map(),
  }],
  ["EarlierAncestors", {
    kinds: [],
    fields: new Map([
      [1, {"name":"ancestors","wire":2,"many":true,"message":"Ancestor"}],
      [2, {"name":"deletedAt","wire":0}],
      [3, {"name":"deletedChange","wire":0}],
    ]),
  }],
  ["Earlier", {
    kinds: [{"name":"kind","fields":[2,3,4,5,6,7,8]}],
    fields: new Map([
      [1, {"name":"objectId","wire":2}],
      [2, {"name":"made","wire":2,"message":"Made"}],
      [3, {"name":"object","wire":2,"message":"CanvasObject"}],
      [4, {"name":"ancestors","wire":2,"message":"EarlierAncestors"}],
      [5, {"name":"move","wire":2,"message":"EarlierMove"}],
      [6, {"name":"order","wire":2,"message":"EarlierOrder"}],
      [7, {"name":"point","wire":2,"message":"EarlierPoint"}],
      [8, {"name":"field","wire":2,"message":"EarlierField"}],
    ]),
  }],
  ["SnapshotRun", {
    kinds: [],
    fields: new Map([
      [1, {"name":"author","wire":0}],
      [2, {"name":"stage","wire":0,"values":[0,1,2,3]}],
      [3, {"name":"closedAt","wire":0}],
      [4, {"name":"tooOld","wire":0}],
      [5, {"name":"earlier","wire":2,"many":true,"message":"Earlier"}],
      [6, {"name":"undoSize","wire":0}],
      [7, {"name":"undoItems","wire":0}],
    ]),
  }],
  ["LastStop", {
    kinds: [],
    fields: new Map([
      [1, {"name":"agentId","wire":2}],
      [2, {"name":"personId","wire":2}],
      [3, {"name":"position","wire":0}],
    ]),
  }],
  ["AccessEnd", {
    kinds: [],
    fields: new Map([
      [1, {"name":"personId","wire":2}],
      [2, {"name":"position","wire":0}],
    ]),
  }],
  ["SnapshotPart", {
    kinds: [],
    fields: new Map([
      [1, {"name":"format","wire":0}],
      [2, {"name":"position","wire":0}],
      [3, {"name":"number","wire":0}],
      [4, {"name":"more","wire":0}],
      [5, {"name":"writers","wire":2,"many":true,"message":"Author"}],
      [6, {"name":"objects","wire":2,"many":true,"message":"SnapshotObject"}],
      [7, {"name":"deletedIds","wire":2,"many":true}],
      [8, {"name":"clients","wire":2,"many":true,"message":"SnapshotClient"}],
      [9, {"name":"runs","wire":2,"many":true,"message":"SnapshotRun"}],
      [10, {"name":"forgottenRun","wire":0}],
      [11, {"name":"lastStops","wire":2,"many":true,"message":"LastStop"}],
      [12, {"name":"accessEnds","wire":2,"many":true,"message":"AccessEnd"}],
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
    fields: new Map([
      [1, {"name":"upTo","wire":0}],
    ]),
  }],
  ["CannotTell", {
    kinds: [],
    fields: new Map(),
  }],
  ["Refused", {
    kinds: [],
    fields: new Map([
      [1, {"name":"reason","wire":0,"values":[0,1,2,3,4,5,6,7,8,9,10,11,12,13,14,15,16,17,18,19,20,21,22,23,24,25,26,27,28,29,30,31]}],
    ]),
  }],
  ["Undone", {
    kinds: [],
    fields: new Map([
      [1, {"name":"position","wire":0}],
    ]),
  }],
  ["Answer", {
    kinds: [{"name":"outcome","fields":[3,4,5,6,7]}],
    fields: new Map([
      [1, {"name":"clientId","wire":2}],
      [2, {"name":"editNumber","wire":0}],
      [3, {"name":"saved","wire":2,"message":"Saved"}],
      [4, {"name":"refused","wire":2,"message":"Refused"}],
      [5, {"name":"forgotten","wire":2,"message":"Forgotten"}],
      [6, {"name":"undone","wire":2,"message":"Undone"}],
      [7, {"name":"cannotTell","wire":2,"message":"CannotTell"}],
    ]),
  }],
  ["Question", {
    kinds: [],
    fields: new Map([
      [1, {"name":"editNumber","wire":0}],
      [2, {"name":"digest","wire":2}],
      [3, {"name":"madeIn","wire":2}],
      [4, {"name":"madeAt","wire":0}],
      [5, {"name":"random","wire":2}],
    ]),
  }],
  ["NotInLog", {
    kinds: [],
    fields: new Map([
      [1, {"name":"upTo","wire":0}],
    ]),
  }],
  ["Found", {
    kinds: [{"name":"outcome","fields":[3,4,5,6]}],
    fields: new Map([
      [1, {"name":"editNumber","wire":0}],
      [2, {"name":"random","wire":2}],
      [3, {"name":"saved","wire":2,"message":"Saved"}],
      [4, {"name":"notInLog","wire":2,"message":"NotInLog"}],
      [5, {"name":"cannotTell","wire":2,"message":"CannotTell"}],
      [6, {"name":"refused","wire":2,"message":"Refused"}],
    ]),
  }],
  ["Hello", {
    kinds: [],
    fields: new Map([
      [1, {"name":"protocol","wire":0}],
      [2, {"name":"clientId","wire":2}],
      [3, {"name":"historyId","wire":2}],
      [4, {"name":"position","wire":0}],
      [5, {"name":"page","wire":2}],
      [6, {"name":"pass","wire":2}],
    ]),
  }],
  ["NewPass", {
    kinds: [],
    fields: new Map([
      [1, {"name":"pass","wire":2}],
    ]),
  }],
  ["DragPreview", {
    kinds: [],
    fields: new Map([
      [1, {"name":"objectId","wire":2}],
      [2, {"name":"fields","wire":2,"many":true,"message":"Field"}],
      [3, {"name":"nextEdit","wire":0}],
    ]),
  }],
  ["Mark", {
    kinds: [],
    fields: new Map([
      [1, {"name":"bytes","wire":2}],
    ]),
  }],
  ["Ping", {
    kinds: [],
    fields: new Map(),
  }],
  ["Hold", {
    kinds: [],
    fields: new Map([
      [1, {"name":"grab","wire":0}],
      [2, {"name":"objectIds","wire":2,"many":true}],
      [3, {"name":"over","wire":0}],
    ]),
  }],
  ["ClientMessage", {
    kinds: [{"name":"kind","fields":[2,3,4,5,6,7,8,9]}],
    fields: new Map([
      [1, {"name":"oldestOpenEdit","wire":0}],
      [2, {"name":"hello","wire":2,"message":"Hello"}],
      [3, {"name":"edit","wire":2,"message":"Edit"}],
      [4, {"name":"drag","wire":2,"message":"DragPreview"}],
      [5, {"name":"ping","wire":2,"message":"Ping"}],
      [6, {"name":"mark","wire":2,"message":"Mark"}],
      [7, {"name":"hold","wire":2,"message":"Hold"}],
      [8, {"name":"question","wire":2,"message":"Question"}],
      [9, {"name":"newPass","wire":2,"message":"NewPass"}],
    ]),
  }],
  ["Welcome", {
    kinds: [],
    fields: new Map([
      [1, {"name":"you","wire":2,"message":"Sender"}],
      [2, {"name":"clientId","wire":2}],
      [3, {"name":"historyId","wire":2}],
      [4, {"name":"position","wire":0}],
      [5, {"name":"unreadUpTo","wire":0}],
    ]),
  }],
  ["PeerDrag", {
    kinds: [],
    fields: new Map([
      [1, {"name":"sender","wire":2,"message":"Sender"}],
      [2, {"name":"clientId","wire":2}],
      [3, {"name":"drag","wire":2,"message":"DragPreview"}],
    ]),
  }],
  ["DragsOver", {
    kinds: [],
    fields: new Map(),
  }],
  ["EntryPart", {
    kinds: [],
    fields: new Map([
      [1, {"name":"position","wire":0}],
      [2, {"name":"offset","wire":0}],
      [3, {"name":"size","wire":0}],
      [4, {"name":"bytes","wire":2}],
    ]),
  }],
  ["Reconnect", {
    kinds: [],
    fields: new Map([
      [1, {"name":"reason","wire":0,"values":[0,1,2,3,4,5,6]}],
    ]),
  }],
  ["HoldGranted", {
    kinds: [],
    fields: new Map([
      [1, {"name":"grab","wire":0}],
      [2, {"name":"lifeMs","wire":0}],
    ]),
  }],
  ["PassWanted", {
    kinds: [],
    fields: new Map(),
  }],
  ["Rights", {
    kinds: [],
    fields: new Map([
      [1, {"name":"canView","wire":0}],
      [2, {"name":"canComment","wire":0}],
      [3, {"name":"canSuggest","wire":0}],
      [4, {"name":"canEdit","wire":0}],
      [5, {"name":"canApprove","wire":0}],
      [6, {"name":"canExport","wire":0}],
      [7, {"name":"canAdmin","wire":0}],
    ]),
  }],
  ["RefusedHeld", {
    kinds: [],
    fields: new Map([
      [1, {"name":"clientId","wire":2}],
      [2, {"name":"editNumber","wire":0}],
      [3, {"name":"held","wire":2,"many":true,"message":"Held"}],
    ]),
  }],
  ["Held", {
    kinds: [],
    fields: new Map([
      [1, {"name":"objectId","wire":2}],
      [2, {"name":"holder","wire":2,"message":"Sender"}],
      [3, {"name":"leftMs","wire":0}],
    ]),
  }],
  ["Pong", {
    kinds: [],
    fields: new Map(),
  }],
  ["Later", {
    kinds: [],
    fields: new Map([
      [1, {"name":"editNumber","wire":0}],
      [2, {"name":"reason","wire":0,"values":[0,1,2,3,4]}],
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
    kinds: [{"name":"kind","fields":[1,2,3,4,5,6,7,8,9,10,11,12,13,14,15,16]}],
    fields: new Map([
      [1, {"name":"welcome","wire":2,"message":"Welcome"}],
      [2, {"name":"entries","wire":2,"message":"Entries"}],
      [3, {"name":"answer","wire":2,"message":"Answer"}],
      [4, {"name":"reconnect","wire":2,"message":"Reconnect"}],
      [5, {"name":"drag","wire":2,"message":"PeerDrag"}],
      [6, {"name":"compressed","wire":2,"message":"Compressed"}],
      [7, {"name":"pong","wire":2,"message":"Pong"}],
      [8, {"name":"later","wire":2,"message":"Later"}],
      [9, {"name":"part","wire":2,"message":"EntryPart"}],
      [10, {"name":"dragsOver","wire":2,"message":"DragsOver"}],
      [11, {"name":"mark","wire":2,"message":"Mark"}],
      [12, {"name":"holdGranted","wire":2,"message":"HoldGranted"}],
      [13, {"name":"refusedHeld","wire":2,"message":"RefusedHeld"}],
      [14, {"name":"found","wire":2,"message":"Found"}],
      [15, {"name":"passWanted","wire":2,"message":"PassWanted"}],
      [16, {"name":"rights","wire":2,"message":"Rights"}],
    ]),
  }],
]);

export type Root = "Edit" | "EditContent" | "Entry" | "SnapshotPart" | "ClientMessage" | "ServerMessage";

/** Every field, kind and enum value in these bytes that the schema does not have. Only for tests. */
export const findUnknown = (root: Root, bytes: Uint8Array): ReadonlyArray<Unknown> =>
  unknownIn(messages, root, bytes);
