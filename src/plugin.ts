import type { CompilerContext } from "./codegen/context";

// ─── onde extension module table ──────────────────────────────────────────
// Inputs are compact tuples; registered modules are immediately flattened into
// parallel columns so runtime module records are never arrays of objects.
export type OndeFunction = (argList: number, ctx: CompilerContext) => any;
export type OndeModule = [specifier: string, loader: string, memberNames: string[], memberFunctions: OndeFunction[]];
export type OndePlugin = OndeModule[];
export type Build = OndeModule[];

type ModuleTable = [
  specifiers: string[],
  loaders: string[],
  memberStarts: number[],
  memberCounts: number[],
  memberNames: string[],
  memberFunctions: OndeFunction[],
];

const moduleSpecifiers: string[] = [];
const moduleLoaders: string[] = [];
const moduleMemberStarts: number[] = [];
const moduleMemberCounts: number[] = [];
const moduleMemberNames: string[] = [];
const moduleMemberFunctions: OndeFunction[] = [];

export function plugin(contributed: OndePlugin): void {
  for (let moduleIndex = 0; moduleIndex < contributed.length; moduleIndex++) {
    const module = contributed[moduleIndex];
    const outputIndex = moduleSpecifiers.length;
    moduleSpecifiers[outputIndex] = module[0];
    moduleLoaders[outputIndex] = module[1];
    moduleMemberStarts[outputIndex] = moduleMemberNames.length;
    const names = module[2];
    const functions = module[3];
    moduleMemberCounts[outputIndex] = names.length;
    for (let memberIndex = 0; memberIndex < names.length; memberIndex++) {
      const outputMember = moduleMemberNames.length;
      moduleMemberNames[outputMember] = names[memberIndex];
      moduleMemberFunctions[outputMember] = functions[memberIndex];
    }
  }
}

export function loadModules(): ModuleTable {
  return [
    moduleSpecifiers,
    moduleLoaders,
    moduleMemberStarts,
    moduleMemberCounts,
    moduleMemberNames,
    moduleMemberFunctions,
  ];
}

// Is `specifier` a module contributed by an enabled extension?
export function isModule(specifier: string, ctx: CompilerContext): boolean {
  const specifiers = ctx.modules[0];
  for (let index = 0; index < specifiers.length; index++) {
    if (specifiers[index] === specifier) return true;
  }
  return false;
}

// The member a <specifier>.<member>(...) call resolves to.
export function resolveMember(specifier: string, member: string, ctx: CompilerContext): OndeFunction | undefined {
  const specifiers = ctx.modules[0];
  const starts = ctx.modules[2];
  const counts = ctx.modules[3];
  const names = ctx.modules[4];
  const functions = ctx.modules[5];
  for (let moduleIndex = 0; moduleIndex < specifiers.length; moduleIndex++) {
    if (specifiers[moduleIndex] !== specifier) continue;
    const start = starts[moduleIndex];
    const count = counts[moduleIndex];
    for (let memberIndex = 0; memberIndex < count; memberIndex++) {
      const index = start + memberIndex;
      if (names[index] === member) return functions[index];
    }
  }
  return undefined;
}
