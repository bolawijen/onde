import type { CompilerContext, OndeModule } from "./codegen/context";

// ─── onde extensions ─────────────────────────────────────────────────────
// An onde extension is a Bun plugin: it registers once with
// `plugin({ name, setup })` and its `setup(build)` contributes modules with
// `build.module(specifier, loader, contents)`. `loader` is carried through for
// Bun fidelity; onde knows how to compile the "object" loader, whose
// `contents` maps each exported name to the codegen function that lowers a
// call to it. Extensions live in src/extensions/ and self-register on import.

// A module member: the codegen function behind one exported name.
export type OndeFunction = OndeModule["memberFunctions"][number];

export type Build = {
  modules: OndeModule[];
};

export type OndePlugin = {
  name: string;
  modules: OndeModule[];
};

// Keep the registration table flat. Plugin metadata does not need a runtime
// record per plugin once its static module contributions have been registered.
const registryModules: OndeModule[] = [];

export function plugin(p: OndePlugin): void {
  const contributed = p.modules;
  const contributedCount = contributed.length;
  for (let moduleIndex = 0; moduleIndex < contributedCount; moduleIndex++) {
    const index = registryModules.length;
    registryModules[index] = contributed[moduleIndex];
  }
}

// Plugin contributions are static module records. This keeps registration
// data-driven and lets the native selfhost compiler link modules without
// executing setup callbacks or parsing package.json at compile time.
export function loadModules(): OndeModule[] {
  return registryModules;
}

// Is `specifier` a module contributed by an enabled extension? Decides whether
// `import ... from "<specifier>"` binds anything.
export function isModule(specifier: string, ctx: CompilerContext): boolean {
  for (let index = 0; index < ctx.modules.length; index++) {
    const module = ctx.modules[index];
    if (module.specifier === specifier) return true;
  }
  return false;
}

// The member a `<specifier>.<member>(...)` call resolves to, or undefined when
// no enabled extension contributed it.
export function resolveMember(specifier: string, member: string, ctx: CompilerContext): OndeFunction | undefined {
  for (let index = 0; index < ctx.modules.length; index++) {
    const module = ctx.modules[index];
    if (module.specifier !== specifier) continue;
    const names = module.memberNames;
    const functions = module.memberFunctions;
    for (let memberIndex = 0; memberIndex < names.length; memberIndex++) {
      if (names[memberIndex] === member) return functions[memberIndex];
    }
  }
  return undefined;
}
