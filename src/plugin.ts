import type { CompilerContext, OndeModule } from "./codegen/context";

// ─── onde extensions ─────────────────────────────────────────────────────
// An onde extension is a Bun plugin: it registers once with
// `plugin({ name, setup })` and its `setup(build)` contributes modules with
// `build.module(specifier, loader, contents)`. `loader` is carried through for
// Bun fidelity; onde knows how to compile the "object" loader, whose
// `contents` maps each exported name to the codegen function that lowers a
// call to it. Extensions live in src/extensions/ and self-register on import.

// A module member: the codegen function behind one exported name.
export type OndeFunction = OndeModule["members"][string];

export type Build = {
  modules: OndeModule[];
};

export type OndePlugin = {
  name: string;
  modules: OndeModule[];
};

const registry: OndePlugin[] = [];

export function plugin(p: OndePlugin): void {
  registry.push(p);
}

// Plugin contributions are static module records. This keeps registration
// data-driven and lets the native selfhost compiler link modules without
// executing setup callbacks or parsing package.json at compile time.
export function loadModules(): OndeModule[] {
  const modules: OndeModule[] = [];
  const registryCount = registry.length;
  for (let index = 0; index < registryCount; index++) {
    const pluginEntry = registry[index];
    const contributed = pluginEntry.modules;
    const contributedCount = contributed.length;
    for (let moduleIndex = 0; moduleIndex < contributedCount; moduleIndex++)
      modules.push(contributed[moduleIndex]);
  }
  return modules;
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
    if (module.specifier === specifier) return module.members[member];
  }
  return undefined;
}
