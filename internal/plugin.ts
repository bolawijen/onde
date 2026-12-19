import type { CompilerContext } from "../node_modules/codegen/context";

// API modules declare a static TypeScript spec. Every exported emitter receives
// the compact argument-list id and the compiler context.
export type OndeFunction = (args: number, ctx: CompilerContext) => any;
export type OndeModule = [string, string, string[], OndeFunction[]];

type ModuleTable = [string[], string[], number[], number[], string[], OndeFunction[]];

export function loadModules(modules: readonly OndeModule[]): ModuleTable {
  const moduleSpecifiers: string[] = [];
  const moduleLoaders: string[] = [];
  const moduleMemberStarts: number[] = [];
  const moduleMemberCounts: number[] = [];
  const moduleMemberNames: string[] = [];
  const moduleMemberFunctions: OndeFunction[] = [];

  for (let moduleIndex = 0; moduleIndex < modules.length; moduleIndex++) {
    const module = modules[moduleIndex];
    const outputIndex = moduleSpecifiers.length;
    moduleSpecifiers[outputIndex] = module[0];
    moduleLoaders[outputIndex] = module[1];
    moduleMemberStarts[outputIndex] = moduleMemberNames.length;
    const names = module[2];
    const functions = module[3];
    if (names.length !== functions.length)
      throw new TypeError(`API module "${module[0]}" has mismatched member specs`);
    moduleMemberCounts[outputIndex] = names.length;
    for (let memberIndex = 0; memberIndex < names.length; memberIndex++) {
      const outputMember = moduleMemberNames.length;
      moduleMemberNames[outputMember] = names[memberIndex];
      moduleMemberFunctions[outputMember] = functions[memberIndex];
    }
  }

  return [
    moduleSpecifiers, moduleLoaders, moduleMemberStarts,
    moduleMemberCounts, moduleMemberNames, moduleMemberFunctions,
  ];
}

export function isModule(specifier: string, ctx: CompilerContext): boolean {
  const specifiers = ctx.modules[0];
  for (let index = 0; index < specifiers.length; index++)
    if (specifiers[index] === specifier) return true;
  return false;
}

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
