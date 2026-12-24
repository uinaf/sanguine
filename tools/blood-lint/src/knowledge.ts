import { kid, kidsOf, type Node } from "./tree.ts";

/**
 * `name` is a full name, a scalar, `str`, `[]`, `(,)`, `()`, or `?` for unknown. `[?]` is a literal that
 * Blood makes a `Vec` or an array. `why` explains a `?`.
 */
export type Type = { name: string; args: Array<Type>; view: boolean; why?: string };

export type Verdict = "yes" | "no" | "unknown";

/** Where a short name is written: its namespace, the type that it extends and its type parameters. */
export type Home = { namespace: string; owner: string; generics: Set<string> };

export type Parameter = { type: Type; access: string };

export type Declaration = {
  name: string;
  where: string;
  prelude: boolean;
  /** Declared in a package that connects the core to a host. */
  host: boolean;
  generics: Array<string>;
} & (
  | {
      kind: "function";
      params: Array<Parameter>;
      result: Type;
      fails: boolean;
    }
  | { kind: "struct"; copy: boolean; fields: Map<string, Type> }
  | { kind: "enum"; copy: boolean; variants: Map<string, Map<string, Type>> }
  | { kind: "alias" | "const"; type: () => Type }
  | { kind: "trait" }
);

export type FunctionDeclaration = Extract<Declaration, { kind: "function" }>;

export type Knowledge = {
  names: Map<string, Array<Declaration>>;
  members: Map<string, Array<FunctionDeclaration>>;
};

export type Known = {
  path: string;
  root: Node;
  host: boolean;
  line: (offset: number) => number;
};

const scalars = new Set("bool u8 u16 u32 u64 i8 i16 i32 i64 f16 f32 f64 integer ()".split(" "));

const floats = new Set(["f16", "f32", "f64"]);

const plain = (name: string, args: Array<Type> = []): Type => ({ name, args, view: false });

export const unknown = plain("?");

export const scalar = (name: string): Type => plain(name);

export const isScalar = (type: Type): boolean => scalars.has(type.name);

export const isKnown = (type: Type): boolean => type.name !== "?";

export const isComplete = (type: Type): boolean => isKnown(type) && type.args.every(isComplete);

export function homeOf(item: Node): Home {
  const namespace = kid(item, "namespace")?.text ?? "";
  const full = fullName(namespace, item.text);
  const outer = full.slice(0, Math.max(full.lastIndexOf("."), 0));

  return {
    namespace,
    owner: outer === namespace ? "" : outer,
    generics: new Set(kidsOf(item, "generic").map((generic) => generic.text)),
  };
}

function fullName(namespace: string, name: string): string {
  return namespace === "" || name.startsWith("std.") ? name : `${namespace}.${name}`;
}

/** Blood's own order: the extended type, the namespace, the name as written, then the prelude. */
export function lookUp(knowledge: Knowledge, home: Home, name: string): Array<Declaration> {
  const absolute = name.startsWith("std.");

  const spellings = [
    ...(absolute || home.owner === "" ? [] : [`${home.owner}.${name}`]),
    ...(absolute || home.namespace === "" ? [] : [`${home.namespace}.${name}`]),
    name,
  ];

  for (const spelling of spellings) {
    const found = knowledge.names.get(spelling);

    if (found !== undefined) {
      return found;
    }
  }

  const [head = ""] = name.split(".");
  const isPrelude = knowledge.names.get(`std.${head}`)?.some(({ prelude }) => prelude) === true;

  return isPrelude ? (knowledge.names.get(`std.${name}`) ?? []) : [];
}

export function readType(knowledge: Knowledge, home: Home, node: Node | undefined): Type {
  if (node === undefined) {
    return unknown;
  }

  const inner = (): Array<Type> => node.kids.map((child) => readType(knowledge, home, child));

  switch (node.kind) {
    case "NamedType": {
      if (home.generics.has(node.text) || node.text === "Self") {
        return plain(`'${node.text}`);
      }

      if (scalars.has(node.text) || node.text === "str") {
        return plain(node.text);
      }

      const found = lookUp(knowledge, home, node.text);
      const [declared] = found;

      if (declared === undefined) {
        return { ...unknown, why: `No file declares \`${node.text}\`.` };
      }

      if (found.length > 1) {
        const places = found.map(({ where }) => where).join(" and ");

        return { ...unknown, why: `\`${declared.name}\` is declared at ${places}.` };
      }

      return declared.kind === "alias" ? declared.type() : plain(declared.name, inner());
    }

    case "ViewType":
      return { ...readType(knowledge, home, kid(node, "element")), view: true };
    case "SliceType":
      return { ...plain("[]", inner()), view: true };
    case "ArrayType":
      return plain("[]", inner());
    case "TupleType":
      return plain("(,)", inner());
    case "UnitType":
      return plain("()");
    case "SimdType":
      return plain("simd", [plain(node.text)]);
    default:
      return { ...unknown, args: inner() };
  }
}

function add<Value>(map: Map<string, Array<Value>>, key: string, value: Value): void {
  map.set(key, [...(map.get(key) ?? []), value]);
}

function derivesCopy(node: Node): boolean {
  return kidsOf(node, "attribute").some(
    ({ text, kids }) =>
      text === "derive" &&
      kids.some(({ role, text: trait }) => role === "arg" && /^(?:std\.)?Copy$/u.test(trait)),
  );
}

type Reader = (node: Node | undefined) => Type;

function functionFrom(
  node: Node,
  read: Reader,
): Omit<FunctionDeclaration, "name" | "where" | "prelude" | "host" | "generics"> {
  const result = kid(node, "return");

  return {
    kind: "function",
    params: kidsOf(node, "param").map((param) => ({
      type: read(kid(param, "type")),
      access: param.access,
    })),
    result: result === undefined ? plain("()") : read(result),
    fails: kid(node, "fails") !== undefined,
  };
}

const fieldsOf = (node: Node, read: Reader): Map<string, Type> =>
  new Map(kidsOf(node, "field").map((field) => [field.text, read(kid(field, "type"))]));

type Pending = { node: Node; name: string; where: string; host: boolean; home: Home };

function pendingIn({ path, root, host, line }: Known): Array<Pending> {
  const list = (node: Node, namespace: string, prefix: string): Array<Pending> => {
    const name = prefix === "" ? fullName(namespace, node.text) : `${prefix}.${node.text}`;
    const own = homeOf(node);
    const home = { ...own, namespace, owner: prefix === "" ? own.owner : prefix };
    const here = { node, name, where: `${path}:${line(node.lo)}`, host, home };

    return ["Trait", "Service", "Impl"].includes(node.kind)
      ? [here, ...kidsOf(node, "item").flatMap((member) => list(member, namespace, name))]
      : [here];
  };

  return kidsOf(root, "item").flatMap((item) => list(item, kid(item, "namespace")?.text ?? "", ""));
}

function once(read: () => Type): () => Type {
  let type: Type | undefined;

  return () => {
    if (type === undefined) {
      type = unknown;
      type = read();
    }

    return type;
  };
}

/** What the files declare, on top of what is known already. */
export function learn(files: Array<Known>, before?: Knowledge): Knowledge {
  const knowledge: Knowledge = { names: new Map(before?.names), members: new Map(before?.members) };
  const pending = files.flatMap(pendingIn);
  const waiting: Array<() => void> = [];

  const declare = (declaration: Declaration): void => {
    add(knowledge.names, declaration.name, declaration);

    if (declaration.kind === "function") {
      add(
        knowledge.members,
        declaration.name.slice(declaration.name.lastIndexOf(".") + 1),
        declaration,
      );
    }
  };

  for (const { node, name, where, host, home } of pending) {
    const common = {
      name,
      where,
      host,
      prelude: kidsOf(node, "attribute").some(({ text }) => text === "prelude"),
      generics: kidsOf(node, "generic").map(({ text }) => text),
    };

    const read: Reader = (type) => readType(knowledge, home, type);

    switch (node.kind) {
      case "Fn":
      case "Sig": {
        const empty: FunctionDeclaration = { ...common, ...functionFrom(node, () => unknown) };

        declare(empty);
        waiting.push(() => {
          Object.assign(empty, functionFrom(node, read));
        });
        break;
      }

      case "Struct": {
        const fields = new Map<string, Type>();

        declare({ ...common, kind: "struct", copy: derivesCopy(node), fields });
        waiting.push(() => {
          for (const [field, type] of fieldsOf(node, read)) {
            fields.set(field, type);
          }
        });
        break;
      }

      case "Enum": {
        const variants = new Map(
          kidsOf(node, "variant").map(({ text }) => [text, new Map<string, Type>()]),
        );

        declare({ ...common, kind: "enum", copy: derivesCopy(node), variants });
        waiting.push(() => {
          for (const variant of kidsOf(node, "variant")) {
            variants.set(variant.text, fieldsOf(variant, read));
          }
        });
        break;
      }

      case "Alias":
      case "Const":
        declare({
          ...common,
          kind: node.kind === "Alias" ? "alias" : "const",
          type: once(() => read(kid(node, "type"))),
        });
        break;
      case "Trait":
      case "Service":
        declare({ ...common, kind: "trait" });
        break;
    }
  }

  for (const finish of waiting) {
    finish();
  }

  return knowledge;
}

function all(verdicts: Array<Verdict>): Verdict {
  if (verdicts.includes("no")) {
    return "no";
  }

  return verdicts.includes("unknown") ? "unknown" : "yes";
}

function declarationOf(knowledge: Knowledge, type: Type): Declaration | undefined {
  const [declared, ...others] = knowledge.names.get(type.name) ?? [];

  return others.length === 0 ? declared : undefined;
}

export function isCopy(knowledge: Knowledge, type: Type): Verdict {
  if (scalars.has(type.name) || type.name === "simd") {
    return "yes";
  }

  if (type.name === "str") {
    return "no";
  }

  const parts = type.args.map((argument) => isCopy(knowledge, argument));

  if (type.name === "[]" || type.name === "(,)") {
    return all(parts);
  }

  const declared = declarationOf(knowledge, type);

  if (declared?.kind !== "struct" && declared?.kind !== "enum") {
    return "unknown";
  }

  return declared.copy ? all(parts) : "no";
}

function fill(type: Type, given: Map<string, Type>): Type {
  const found = type.name.startsWith("'") ? given.get(type.name.slice(1)) : undefined;

  return found === undefined
    ? { ...type, args: type.args.map((argument) => fill(argument, given)) }
    : { ...found, view: found.view || type.view };
}

function settle(type: Type): Type {
  return type.name.startsWith("'") ? unknown : { ...type, args: type.args.map(settle) };
}

function bindings(declared: Declaration, type: Type): Map<string, Type> {
  return new Map(
    declared.generics.flatMap((name, index) => {
      const argument = type.args[index];

      return argument === undefined ? [] : [[name, argument]];
    }),
  );
}

export function fieldType(knowledge: Knowledge, type: Type, field: string): Type {
  if (type.name === "(,)") {
    return type.args[Number(field)] ?? unknown;
  }

  const declared = declarationOf(knowledge, type);
  const found = declared?.kind === "struct" ? declared.fields.get(field) : undefined;

  return declared === undefined || found === undefined
    ? unknown
    : settle(fill(found, bindings(declared, type)));
}

export function variantFields(
  knowledge: Knowledge,
  type: Type,
  variant: string,
): Map<string, Type> {
  const declared = declarationOf(knowledge, type);

  const fields =
    declared?.kind === "enum"
      ? declared.variants.get(variant)
      : declared?.kind === "struct"
        ? declared.fields
        : undefined;

  return new Map(
    declared === undefined
      ? []
      : [...(fields ?? [])].map(([name, inner]) => [
          name,
          settle(fill(inner, bindings(declared, type))),
        ]),
  );
}

function match(wanted: Type, given: Type, found: Map<string, Type>): void {
  if (wanted.name.startsWith("'")) {
    const name = wanted.name.slice(1);
    const before = found.get(name);

    if (before === undefined || !isComplete(before)) {
      found.set(name, given);
    }
  } else if (wanted.name === given.name) {
    for (const [index, argument] of wanted.args.entries()) {
      match(argument, given.args[index] ?? unknown, found);
    }
  }
}

export function resultType(
  declared: FunctionDeclaration,
  given: Array<Type>,
  written: Array<Type>,
): Type {
  const found = new Map<string, Type>();

  for (const [index, type] of given.entries()) {
    const param = declared.params[index];

    if (param !== undefined && isKnown(type)) {
      match(param.type, type, found);
    }
  }

  for (const [index, type] of written.entries()) {
    const name = declared.generics[index];

    if (name !== undefined) {
      found.set(name, type);
    }
  }

  return settle(fill(declared.result, found));
}

/** The functions that `value.name(...)` can mean. With an unknown type, every method of that name. */
export function methodsOf(
  knowledge: Knowledge,
  name: string,
  type: Type,
): { sure: boolean; found: Array<FunctionDeclaration> } {
  const owner = type.name === "[]" ? "slice" : type.name;

  const own = isKnown(type)
    ? [`${owner}.${name}`, `std.${owner}.${name}`]
        .flatMap((full) => knowledge.names.get(full) ?? [])
        .flatMap((declared) => (declared.kind === "function" ? [declared] : []))
    : [];

  return own.length === 1
    ? { sure: true, found: own }
    : {
        sure: false,
        found: (knowledge.members.get(name) ?? []).filter(({ params }) => params.length > 0),
      };
}

export function hasFloat(knowledge: Knowledge, type: Type, seen = new Set<string>()): boolean {
  if (floats.has(type.name) || type.args.some((argument) => hasFloat(knowledge, argument, seen))) {
    return true;
  }

  if (seen.has(type.name)) {
    return false;
  }

  seen.add(type.name);

  const declared = declarationOf(knowledge, type);

  const within = (fields: Map<string, Type>): boolean =>
    [...fields.values()].some((inner) => hasFloat(knowledge, inner, seen));

  if (declared?.kind === "struct") {
    return within(declared.fields);
  }

  return declared?.kind === "enum" && [...declared.variants.values()].some(within);
}

export function hasView(type: Type): boolean {
  return type.view || type.args.some(hasView);
}

export function isBuiltInRead(name: string): boolean {
  return name === "clone" || name === "copy" || name === "to_owned";
}
