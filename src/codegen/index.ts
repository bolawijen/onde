import { readIntern, readInternText, readNameId, readUtf8, writeIntern } from "../name";
import { funcIndex } from "./functions";
import { visit } from "./codegen";
import { CompilerContext } from "./context";
import { resetTables } from "./tables";
import { collectFunctions, functionBlobs } from "./functions";
import { SyntaxKind } from "../parser/syntax";
import { AstTable, nodeLength } from "../parser/ast";
import { lex } from "../parser/lexer";

export type LinkedSource = { specifier: string; ast: AstTable };

function registerPluginFunctions(ctx: CompilerContext): void {
  for (const m of ctx.modules) {
    for (const [name, fn] of Object.entries(m.members)) {
      const id = writeIntern(name, ctx);
      ctx.builtins[id] = fn;
    }
  }
}

export * as string from "./string";
export * as type from "./type";
export { createContext } from "./context";

export function generate(ast: AstTable, ctx) {
  // Intern only the members of the enabled extensions, so an extension that is
  // not enabled contributes no names (and no data bytes) to the output.
  registerPluginFunctions(ctx);
  ctx.localModuleSpecs.length = 0;
  ctx.localImportNames.length = 0;
  // console.debug('generate', {ast, ctx})
  const kinds = (ast as AstTable).kinds;
  if (kinds) {
    if (kinds.length) visit(0, ast, ctx);
  } else {
    const upstream = ast as UpstreamNode;
    upstream.kinds = [upstream.kind];
    visit(0, ast, ctx);
  }

  // console.debug('after codegen', ctx)

  return ctx
}

// Link named imports between native source tables when every dependency has
// function-only module scope. Runtime module state and re-exports need a real
// module storage model and are rejected here instead of being flattened.
export function generateModules(entry: AstTable, dependencies: LinkedSource[], ctx: CompilerContext): CompilerContext {
  const specs: string[] = [];
  for (const dependency of dependencies) {
    if (specs.includes(dependency.specifier)) {
      ctx.warnings.push(`duplicate linked module specifier "${dependency.specifier}"`);
      return ctx;
    }
    specs.push(dependency.specifier);
    const tokens = lex(dependency.ast.source).tokens;
    let token = 0;
    for (let node = dependency.ast.firstChildren[0]; node !== -1; node = dependency.ast.nextSiblings[node]) {
      const kind = dependency.ast.kinds[node];
      while (token < tokens.kinds.length && tokens.starts[token] < dependency.ast.starts[node]) token++;
      const isExported = token > 0 && tokens.kinds[token - 1] === SyntaxKind.ExportKeyword;
      if (kind === SyntaxKind.VariableStatement) {
        const declaration = dependency.ast.firstChildren[node];
        const name = declaration === -1 ? -1 : dependency.ast.firstChildren[declaration];
        const initializer = name === -1 ? -1 : dependency.ast.nextSiblings[name];
        const text = readUtf8(dependency.ast.source, dependency.ast.starts[node], nodeLength(dependency.ast, node));
        if (!isExported || !text.startsWith("const ") || declaration === -1 ||
            dependency.ast.nextSiblings[declaration] !== -1 || name === -1 ||
            dependency.ast.kinds[name] !== SyntaxKind.Identifier || initializer === -1 ||
            dependency.ast.kinds[initializer] !== SyntaxKind.NumericLiteral) {
          ctx.warnings.push(`linked module "${dependency.specifier}" has unsupported top-level state at byte ${dependency.ast.starts[node]}`);
          return ctx;
        }
      } else if (kind !== SyntaxKind.FunctionDeclaration && kind !== SyntaxKind.ImportDeclaration &&
          kind !== SyntaxKind.InterfaceDeclaration && kind !== SyntaxKind.TypeAliasDeclaration) {
        ctx.warnings.push(`linked module "${dependency.specifier}" has unsupported top-level state at byte ${dependency.ast.starts[node]}`);
        return ctx;
      }
    }
  }

  const bySpecifier = new Map<string, AstTable>();
  for (const dependency of dependencies) bySpecifier.set(dependency.specifier, dependency.ast);
  const exportedNames = (source: AstTable): Set<string> => {
    const names = new Set<string>();
    const tokens = lex(source.source).tokens;
    let token = 0;
    for (let node = source.firstChildren[0]; node !== -1; node = source.nextSiblings[node]) {
      const kind = source.kinds[node];
      if (kind !== SyntaxKind.FunctionDeclaration && kind !== SyntaxKind.VariableStatement) continue;
      while (token < tokens.kinds.length && tokens.starts[token] < source.starts[node]) token++;
      if (token === 0 || tokens.kinds[token - 1] !== SyntaxKind.ExportKeyword) continue;
      const declaration = kind === SyntaxKind.VariableStatement ? source.firstChildren[node] : node;
      const name = declaration === -1 ? -1 : source.firstChildren[declaration];
      if (name !== -1 && source.kinds[name] === SyntaxKind.Identifier)
        names.add(readUtf8(source.source, source.starts[name], nodeLength(source, name)));
    }
    return names;
  };
  const moduleExports = new Map<string, Set<string>>();
  for (const dependency of dependencies)
    moduleExports.set(dependency.specifier, exportedNames(dependency.ast));

  const checkImports = (source: AstTable): boolean => {
    for (let node = source.firstChildren[0]; node !== -1; node = source.nextSiblings[node]) {
      if (source.kinds[node] !== SyntaxKind.ImportDeclaration) continue;
      if (readUtf8(source.source, source.starts[node], nodeLength(source, node)).startsWith("import type ")) continue;
      let spec = "";
      let namedBindings = false;
      const names: string[] = [];
      let hasNamespace = false;
      for (let child = source.firstChildren[node]; child !== -1; child = source.nextSiblings[child]) {
        const kind = source.kinds[child];
        const text = readUtf8(source.source, source.starts[child], nodeLength(source, child));
        if (kind === SyntaxKind.StringLiteral) spec = text.slice(1, -1);
        else if (kind === SyntaxKind.ImportSpecifier) {
          if (text.startsWith("*")) {
            hasNamespace = true;
            continue;
          }
          // The linker validates the exported name, while codegen's native
          // import lowering binds the local alias used by call sites.
          const alias = text.indexOf(" as ");
          names.push((alias < 0 ? text : text.slice(0, alias)).trim());
        }
      }
      if (hasNamespace) {
        if (!moduleExports.has(spec) && !ctx.modules.some((module) => module.specifier === spec)) {
          ctx.warnings.push(`native selfhost cannot resolve linked namespace module "${spec}"`);
          return false;
        }
        if (moduleExports.has(spec)) continue;
      }
      if (names.length === 0) continue;
      const declarationText = readUtf8(source.source, source.starts[node], nodeLength(source, node));
      namedBindings = declarationText.slice(0, declarationText.indexOf(spec)).includes("{");
      if (!namedBindings) {
        ctx.warnings.push(`linked imports support named bindings only at byte ${source.starts[node]}`);
        return false;
      }
      const exports = moduleExports.get(spec);
      if (!exports) {
        if (ctx.modules.some((module) => module.specifier === spec)) continue;
        ctx.warnings.push(`native selfhost cannot resolve linked module "${spec}"`);
        return false;
      }
      for (const name of names) {
        if (!exports.has(name)) {
          ctx.warnings.push(`linked module "${spec}" does not export function "${name}"`);
          return false;
        }
      }
    }
    return true;
  };
  if (!checkImports(entry) || dependencies.some((dependency) => !checkImports(dependency.ast))) return ctx;

  ctx.localModuleSpecs = specs;
  ctx.localImportNames.length = 0;
  registerPluginFunctions(ctx);
  resetTables(ctx);

  collectFunctions(entry, ctx);
  for (const dependency of dependencies) collectFunctions(dependency.ast, ctx, true);

  // Give each local import binding an entry in the function table. This keeps
  // call-site lookup name-based while allowing an imported function to have a
  // different local name (for example, { original as alias }).
  const sources = [entry, ...dependencies.map((dependency) => dependency.ast)];
  ctx.namespaceImports = {};
  ctx.namespaceConstants = {};
  for (const source of sources) {
    for (let node = source.firstChildren[0]; node !== -1; node = source.nextSiblings[node]) {
      if (source.kinds[node] !== SyntaxKind.ImportDeclaration) continue;
      let spec = "";
      const imports: { imported: string; local: string }[] = [];
      let namespace: string | undefined;
      for (let child = source.firstChildren[node]; child !== -1; child = source.nextSiblings[child]) {
        const raw = readUtf8(source.source, source.starts[child], nodeLength(source, child));
        if (source.kinds[child] === SyntaxKind.StringLiteral) spec = raw.slice(1, -1);
        else if (source.kinds[child] === SyntaxKind.ImportSpecifier) {
          if (raw.startsWith("*")) {
            const alias = raw.match(/^\*\s+as\s+(.+)$/);
            if (alias) namespace = alias[1].trim();
            continue;
          }
          const alias = raw.indexOf(" as ");
          const imported = (alias < 0 ? raw : raw.slice(0, alias)).trim();
          const local = (alias < 0 ? raw : raw.slice(alias + 4)).trim();
          imports.push({ imported, local });
        }
      }
      const dependency = dependencies.find((item) => item.specifier === spec);
      if (!dependency) continue;
      if (namespace) {
        const exports = moduleExports.get(spec) ?? new Set<string>();
        const members: Record<string, number> = {};
        for (const member of exports) {
          const target = funcIndex(member, ctx);
          if (target !== -1) members[member] = target;
        }
        ctx.namespaceImports[writeIntern(namespace, ctx)] = members;
      }
      for (const binding of imports) {
        const importedId = readIntern(binding.imported, ctx);
        const target = ctx.funcNames.indexOf(importedId);
        if (target === -1) continue;
        const localId = writeIntern(binding.local, ctx);
        if (localId === importedId || ctx.funcNames.includes(localId)) continue;
        ctx.funcNames.push(localId);
        ctx.funcParams.push(ctx.funcParams[target]);
        ctx.funcStmts.push(ctx.funcStmts[target]);
        ctx.funcSources.push(ctx.funcSources[target]);
        ctx.funcOffsets.push(-1);
      }
    }
  }

  for (let i = 0; i < ctx.funcNames.length; i++) {
    if (ctx.funcNames.indexOf(ctx.funcNames[i]) !== i) {
      ctx.warnings.push("linked modules contain duplicate function names");
      return ctx;
    }
  }

  const visitTopLevel = (source: AstTable, importsOnly: boolean): void => {
    for (let node = source.firstChildren[0]; node !== -1; node = source.nextSiblings[node]) {
      const kind = source.kinds[node];
      if (kind === SyntaxKind.FunctionDeclaration) continue;
      if (importsOnly && kind !== SyntaxKind.ImportDeclaration) continue;
      visit(node, source, ctx);
    }
  };
  // Materialise dependency constants before compiling entry expressions that
  // may reference them. Only the validated single numeric const form reaches here.
  for (const dependency of dependencies) {
    for (let node = dependency.ast.firstChildren[0]; node !== -1; node = dependency.ast.nextSiblings[node])
      if (dependency.ast.kinds[node] === SyntaxKind.VariableStatement) visit(node, dependency.ast, ctx);
  }
  // Namespace constants share the same register-backed storage as named imports.
  for (const source of sources) {
    for (let node = source.firstChildren[0]; node !== -1; node = source.nextSiblings[node]) {
      if (source.kinds[node] !== SyntaxKind.ImportDeclaration) continue;
      let spec = "";
      let namespace: string | undefined;
      for (let child = source.firstChildren[node]; child !== -1; child = source.nextSiblings[child]) {
        const raw = readUtf8(source.source, source.starts[child], nodeLength(source, child));
        if (source.kinds[child] === SyntaxKind.StringLiteral) spec = raw.slice(1, -1);
        else if (source.kinds[child] === SyntaxKind.ImportSpecifier && raw.startsWith("*")) {
          const alias = raw.match(/^\\*\\s+as\\s+(.+)$/);
          if (alias) namespace = alias[1].trim();
        }
      }
      if (!namespace) continue;
      const exports = moduleExports.get(spec) ?? new Set<string>();
      const constants: Record<string, number> = {};
      for (const member of exports) {
        if (funcIndex(member, ctx) !== -1) continue;
        const id = readIntern(member, ctx);
        if (id !== -1 && readNameId(id, ctx) !== undefined) constants[member] = id;
      }
      ctx.namespaceConstants[writeIntern(namespace, ctx)] = constants;
    }
  }
  visitTopLevel(entry, false);
  for (const dependency of dependencies) visitTopLevel(dependency.ast, true);

  for (const id of ctx.localImportNames) {
    if (!ctx.funcNames.includes(id) && readNameId(id, ctx) === undefined) {
      ctx.warnings.push(`native linked import "${readInternText(id, ctx)}" is not a linked function or constant`);
    }
  }
  functionBlobs(0, entry, (index, source, state) => visit(index, source, state), ctx);
  return ctx;
}
