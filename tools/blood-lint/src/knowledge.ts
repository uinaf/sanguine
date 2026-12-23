import { kid, kidsOf, lastName, type Node } from "./tree.ts";

export type Type = { name: string; args: Array<Type> };

export type Verdict = "yes" | "no" | "unknown";

type Method = {
  owner: string;
  writes: boolean;
  receiver: string | undefined;
  returns: Type | "nothing" | "unknown";
};

type TypeFacts = { copy: boolean; fields: Map<string, Type | undefined>; alias: Type | undefined };

export type Knowledge = {
  methods: Map<string, Array<Method>>;
  types: Map<string, Array<TypeFacts>>;
};

const copyScalars = new Set(
  "bool u8 u16 u32 u64 i8 i16 i32 i64 f16 f32 f64 integer () simd".split(" "),
);

const builtInReads = new Set(["clone", "to_owned"]);

export function readType(node: Node | undefined): Type | undefined {
  if (node === undefined) {
    return undefined;
  }

  const inner = (): Array<Type> =>
    node.kids.map((child) => readType(child) ?? { name: "?", args: [] });

  switch (node.kind) {
    case "NamedType":
      return { name: lastName(node.text), args: inner() };
    case "ViewType":
      return readType(kid(node, "element"));
    case "SliceType":
    case "ArrayType":
      return { name: "[]", args: inner() };
    case "TupleType":
      return { name: "(,)", args: inner() };
    case "UnitType":
      return { name: "()", args: [] };
    case "SimdType":
      return { name: "simd", args: [] };
    default:
      return undefined;
  }
}

function add<Value>(map: Map<string, Array<Value>>, key: string, value: Value): void {
  const known = map.get(key);

  if (known === undefined) {
    map.set(key, [value]);
  } else {
    known.push(value);
  }
}

function derivesCopy(node: Node): boolean {
  return kidsOf(node, "attribute").some(
    (attribute) =>
      attribute.text === "derive" &&
      attribute.kids.some((argument) => argument.text === "Copy" && argument.role === "arg"),
  );
}

function learnFunction(knowledge: Knowledge, node: Node, trait: string | undefined): void {
  const parts = node.text.split(".");
  const name = parts.at(-1) ?? "";
  const owner = trait ?? parts.at(-2) ?? "";
  const first = kid(node, "param");
  const firstType = readType(first === undefined ? undefined : kid(first, "type"));
  const returns = kid(node, "return");
  const generics = new Set(kidsOf(node, "generic").map((generic) => generic.text));

  const mentionsGeneric = (type: Type): boolean =>
    generics.has(type.name) || type.name === "Self" || type.args.some(mentionsGeneric);

  const returned = readType(returns);

  let result: Method["returns"] = "unknown";

  if (returns === undefined || returned?.name === "()") {
    result = "nothing";
  } else if (returned !== undefined && !mentionsGeneric(returned)) {
    result = returned;
  }

  const receives = new Set([owner, "Self", "str", "[]"]);

  add(knowledge.methods, name, {
    owner,
    writes: first?.access === "mut",
    receiver: receives.has(firstType?.name ?? "") ? firstType?.name : undefined,
    returns: result,
  });
}

function learnItem(knowledge: Knowledge, node: Node, trait: string | undefined): void {
  switch (node.kind) {
    case "Fn":
    case "Sig":
      learnFunction(knowledge, node, trait);
      break;
    case "Struct":
      add(knowledge.types, lastName(node.text), {
        copy: derivesCopy(node),
        fields: new Map(
          kidsOf(node, "field").map((field) => [field.text, readType(kid(field, "type"))]),
        ),
        alias: undefined,
      });
      break;
    case "Enum":
      add(knowledge.types, lastName(node.text), {
        copy: derivesCopy(node),
        fields: new Map(),
        alias: undefined,
      });
      break;
    case "Alias":
      add(knowledge.types, lastName(node.text), {
        copy: false,
        fields: new Map(),
        alias: readType(kid(node, "type")),
      });
      break;
    case "Trait":
      for (const member of kidsOf(node, "item")) {
        learnItem(knowledge, member, lastName(node.text));
      }

      break;
    case "Impl":
      for (const member of kidsOf(node, "item")) {
        learnItem(knowledge, member, readType(kid(node, "type"))?.name ?? "?");
      }

      break;
  }
}

export function learn(files: Iterable<Node>): Knowledge {
  const knowledge: Knowledge = { methods: new Map(), types: new Map() };

  for (const file of files) {
    for (const item of kidsOf(file, "item")) {
      learnItem(knowledge, item, undefined);
    }
  }

  return knowledge;
}

function all(verdicts: Array<Verdict>): Verdict {
  if (verdicts.includes("no")) {
    return "no";
  }

  return verdicts.includes("unknown") ? "unknown" : "yes";
}

export function isCopy(knowledge: Knowledge, type: Type | undefined): Verdict {
  if (type === undefined) {
    return "unknown";
  }

  if (copyScalars.has(type.name)) {
    return "yes";
  }

  if (type.name === "str") {
    return "no";
  }

  const parts = type.args.map((argument) => isCopy(knowledge, argument));

  if (type.name === "[]" || type.name === "(,)") {
    return all(parts);
  }

  const [facts, ...others] = knowledge.types.get(type.name) ?? [];

  if (facts === undefined || others.length > 0) {
    return "unknown";
  }

  if (facts.alias !== undefined) {
    return isCopy(knowledge, facts.alias);
  }

  return facts.copy ? all(parts) : "no";
}

export function fieldType(
  knowledge: Knowledge,
  type: Type | undefined,
  field: string,
): Type | undefined {
  if (type?.name === "(,)") {
    return type.args[Number(field)];
  }

  const [facts, ...others] = type === undefined ? [] : (knowledge.types.get(type.name) ?? []);

  return others.length > 0 || type?.args.length !== 0 ? undefined : facts?.fields.get(field);
}

function candidates(knowledge: Knowledge, name: string, owner: string | undefined): Array<Method> {
  const known = knowledge.methods.get(name) ?? [];
  const owned = known.filter((method) => method.owner === owner);

  return owned.length > 0 ? owned : known;
}

export function mayWrite(knowledge: Knowledge, name: string, type: Type | undefined): boolean {
  const methods = (knowledge.methods.get(name) ?? []).filter(
    ({ receiver }) =>
      receiver !== undefined &&
      (type === undefined || receiver === "Self" || receiver === type.name),
  );

  return methods.length === 0 ? !builtInReads.has(name) : methods.some((method) => method.writes);
}

export function returnsNothing(
  knowledge: Knowledge,
  name: string,
  owner: string | undefined,
): boolean {
  const methods = candidates(knowledge, name, owner);

  return methods.length > 0 && methods.every((method) => method.returns === "nothing");
}

export function returnType(
  knowledge: Knowledge,
  name: string,
  owner: string | undefined,
): Type | undefined {
  const [method, ...others] = candidates(knowledge, name, owner);

  return method === undefined ||
    others.length > 0 ||
    method.returns === "nothing" ||
    method.returns === "unknown"
    ? undefined
    : method.returns;
}
