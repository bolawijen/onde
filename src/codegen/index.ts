import { readIntern, readInternText, readNameId, readNumericConstant, readUtf8, writeIntern } from "../name";
import { funcIndex } from "./functions";
import { visit } from "./codegen";
import type { CompilerContext } from "./context";
import { resetTables } from "./tables";
import { collectFunctions, functionBlobs } from "./functions";
import { SyntaxKind } from "../parser/syntax";
import type { AstTable } from "../parser/ast";
import { AST_FLAG_CONST, AST_FLAG_EXPORTED, AST_FLAG_LET, AST_FLAG_VAR, nodeLength, operatorText } from "../parser/ast";

export type LinkedSource = {
  specifier: string;
  ast: AstTable;
  /** Canonical identity of this source file. */
  sourceId?: string;
  /** Legacy importer identity; prefer a separate LinkedImport edge. */
  importerId?: string;
};

export type LinkedImport = {
  importerId: string;
  specifier: string;
  sourceId: string;
};

/**
 * Resolve an import in its owning source, not in a process-wide specifier
 * namespace. The fallback preserves the compact in-memory linker API used by
 * tests and callers that have no filesystem identities.
 */
export function resolveLinkedSource(
  sourceId: string | undefined,
  specifier: string,
  dependencies: LinkedSource[],
  imports?: LinkedImport[],
): LinkedSource | undefined {
  let matches: (LinkedImport | LinkedSource)[];
  let importedSourceId: string;
  if (sourceId !== undefined && imports !== undefined) {
    matches = imports.filter(
      (entry) => entry.importerId === sourceId && entry.specifier === specifier,
    );
    if (matches.length > 1) return undefined;
    if (matches.length === 1) {
      importedSourceId = (matches[0] as LinkedImport).sourceId;
      matches = dependencies.filter((dependency) => dependency.sourceId === importedSourceId);
      return matches.length === 1 ? matches[0] as LinkedSource : undefined;
    }
  }
  if (sourceId !== undefined) {
    matches = dependencies.filter(
      (dependency) => dependency.importerId === sourceId && dependency.specifier === specifier,
    );
    if (matches.length > 1) return undefined;
    if (matches.length === 1) return matches[0] as LinkedSource;
  }
  matches = dependencies.filter(
    (dependency) => dependency.importerId === undefined && dependency.specifier === specifier,
  );
  return matches.length === 1 ? matches[0] as LinkedSource : undefined;
}

export function moduleImports(source: AstTable): string[] {
  const specifiers: string[] = [];
  for (let node = source.firstChildren[0]; node !== -1; node = source.nextSiblings[node]) {
    if (source.kinds[node] !== SyntaxKind.ImportDeclaration &&
        source.kinds[node] !== SyntaxKind.ExportDeclaration) continue;
    for (let child = source.firstChildren[node]; child !== -1; child = source.nextSiblings[child]) {
      if (source.kinds[child] !== SyntaxKind.StringLiteral) continue;
      const literal = readUtf8(source.source, source.starts[child], nodeLength(source, child));
      if (literal.length >= 2) specifiers.push(literal.slice(1, -1));
      break;
    }
  }
  return specifiers;
}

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
export { loadModuleGraph } from "./module-graph";
export { resolveModulePath } from "./module-resolver";

export function generate(ast: AstTable, ctx) {
  // Intern only the members of the enabled extensions, so an extension that is
  // not enabled contributes no names (and no data bytes) to the output.
  registerPluginFunctions(ctx);
  ctx.localModuleSpecs.length = 0;
  ctx.localModuleImportTables.length = 0;
  ctx.localModuleImportSpecs.length = 0;
  ctx.localImportNames.length = 0;
  // console.debug('generate', {ast, ctx})
  const kinds = (ast as AstTable).kinds;
  if (kinds) {
    if (kinds.length) visit(0, ast, ctx);
  } else {
    // Keep TypeScript nodes intact. A synthetic kinds property makes the
    // visitor mistake the SourceFile for an AstTable and read SoA fields
    // from an upstream node.
    visit(0, ast, ctx);
  }

  // console.debug('after codegen', ctx)

  return ctx
}

function validateUniqueExports(source: AstTable, specifier: string, ctx: CompilerContext): boolean {
  const seen = new Set<string>();
  const add = (name: string): boolean => {
    if (!seen.has(name)) {
      seen.add(name);
      return true;
    }
    ctx.warnings.push(`linked module "${specifier}" declares duplicate export "${name}"`);
    return false;
  };

  for (let node = source.firstChildren[0]; node !== -1; node = source.nextSiblings[node]) {
    const kind = source.kinds[node];
    if (kind === SyntaxKind.ExportDeclaration) {
      for (let child = source.firstChildren[node]; child !== -1; child = source.nextSiblings[child]) {
        if (source.kinds[child] !== SyntaxKind.NamedExports) continue;
        for (let item = source.firstChildren[child]; item !== -1; item = source.nextSiblings[item]) {
          if (source.kinds[item] !== SyntaxKind.ExportSpecifier) continue;
          const imported = source.firstChildren[item];
          if (imported === -1) continue;
          const exported = source.nextSiblings[imported] === -1 ? imported : source.nextSiblings[imported];
          if (!add(readUtf8(source.source, source.starts[exported], nodeLength(source, exported)))) return false;
        }
      }
      continue;
    }
    if (kind !== SyntaxKind.FunctionDeclaration && kind !== SyntaxKind.VariableStatement &&
        kind !== SyntaxKind.ClassDeclaration) continue;
    if ((source.flags[node] & AST_FLAG_EXPORTED) === 0) continue;
    const declaration = kind === SyntaxKind.VariableStatement ? source.firstChildren[node] : node;
    const name = declaration === -1 ? -1 : source.firstChildren[declaration];
    if (name !== -1 && source.kinds[name] === SyntaxKind.Identifier &&
        !add(readUtf8(source.source, source.starts[name], nodeLength(source, name)))) return false;
  }
  return true;
}

function validateLinkedDependencies(dependencies: LinkedSource[], ctx: CompilerContext): boolean {
  ctx.localModuleSpecs.length = 0;
  const sourceIds = new Set<string>();
  const stateNames = new Map<string, { specifier: string; numericValue?: string; exported: boolean }>();
  for (const dependency of dependencies) {
    if (!validateUniqueExports(dependency.ast, dependency.specifier, ctx)) return false;
    if (dependency.sourceId !== undefined) {
      if (sourceIds.has(dependency.sourceId)) {
        ctx.warnings.push(`duplicate linked module identity "${dependency.sourceId}"`);
        return false;
      }
      sourceIds.add(dependency.sourceId);
    } else if (ctx.localModuleSpecs.includes(dependency.specifier)) {
      ctx.warnings.push(`duplicate linked module specifier "${dependency.specifier}"`);
      return false;
    }
    ctx.localModuleSpecs.push(dependency.specifier);
    for (let node = dependency.ast.firstChildren[0]; node !== -1; node = dependency.ast.nextSiblings[node]) {
      const kind = dependency.ast.kinds[node];
      if (kind === SyntaxKind.VariableStatement) {
        const declaration = dependency.ast.firstChildren[node];
        const name = declaration === -1 ? -1 : dependency.ast.firstChildren[declaration];
        const initializer = name === -1 ? -1 : dependency.ast.nextSiblings[name];
        // Module state is a single const binding with an initializer. Whether
        // the initializer itself can be lowered is decided by the ordinary
        // variable lowering, which reports its own warning.
        //
        // let/var are rejected: variables live in r12-r15 and every function
        // restores the caller's registers on return, so writes would be lost.
        const flags = dependency.ast.flags[node];
        const isConst = (flags & AST_FLAG_CONST) !== 0;
        if ((flags & (AST_FLAG_LET | AST_FLAG_VAR)) !== 0) {
          ctx.warnings.push(`linked module "${dependency.specifier}" has mutable top-level state at byte ${dependency.ast.starts[node]}`);
          return false;
        }
        if (!isConst || declaration === -1 ||
            dependency.ast.nextSiblings[declaration] !== -1 || name === -1 ||
            dependency.ast.kinds[name] !== SyntaxKind.Identifier || initializer === -1) {
          ctx.warnings.push(`linked module "${dependency.specifier}" has unsupported top-level state at byte ${dependency.ast.starts[node]}`);
          return false;
        }
        // Linked modules share one flat name table, so two bindings with the
        // same name would silently alias each other.
        const stateName = readUtf8(dependency.ast.source, dependency.ast.starts[name], nodeLength(dependency.ast, name));
        const numericValue = dependency.ast.kinds[initializer] === SyntaxKind.NumericLiteral
          ? readUtf8(dependency.ast.source, dependency.ast.starts[initializer], nodeLength(dependency.ast, initializer))
          : undefined;
        const exported = (flags & AST_FLAG_EXPORTED) !== 0;
        const previousState = stateNames.get(stateName);
        if (previousState !== undefined) {
          // Numeric constants with the same literal value can share one flat
          // binding when at most one declaration is exported. Two exports with
          // the same name remain ambiguous even when their values match.
          if (!(exported && previousState.exported) &&
              numericValue !== undefined && previousState.numericValue === numericValue) continue;
          ctx.warnings.push(
            `linked modules declare top-level state "${stateName}" in both "${previousState.specifier}" and "${dependency.specifier}"`,
          );
          return false;
        }
        stateNames.set(stateName, { specifier: dependency.specifier, numericValue, exported });
      } else if (kind === SyntaxKind.ExpressionStatement) {
        const expression = dependency.ast.firstChildren[node];
        const callee = expression === -1 ? -1 : dependency.ast.firstChildren[expression];
        const calleeName = callee === -1 ? "" :
          readUtf8(dependency.ast.source, dependency.ast.starts[callee], nodeLength(dependency.ast, callee));
        if (expression === -1 || dependency.ast.kinds[expression] !== SyntaxKind.CallExpression ||
            callee === -1 || dependency.ast.kinds[callee] !== SyntaxKind.Identifier || calleeName !== "plugin") {
          ctx.warnings.push(`linked module "${dependency.specifier}" has unsupported top-level state at byte ${dependency.ast.starts[node]}`);
          return false;
        }
      } else if (kind === SyntaxKind.EnumDeclaration) {
        const name = dependency.ast.firstChildren[node];
        const enumName = name === -1 ? "" :
          readUtf8(dependency.ast.source, dependency.ast.starts[name], nodeLength(dependency.ast, name));
        if (enumName !== "AstColumn") {
          ctx.warnings.push(`linked module "${dependency.specifier}" has unsupported top-level enum "${enumName}" at byte ${dependency.ast.starts[node]}`);
          return false;
        }
      } else if (kind === SyntaxKind.ClassDeclaration) {
        const name = dependency.ast.firstChildren[node];
        const className = name === -1 ? "" :
          readUtf8(dependency.ast.source, dependency.ast.starts[name], nodeLength(dependency.ast, name));
        if (className !== "Bytes") {
          ctx.warnings.push(`linked module "${dependency.specifier}" has unsupported top-level class "${className}" at byte ${dependency.ast.starts[node]}`);
          return false;
        }
      } else if (kind !== SyntaxKind.FunctionDeclaration && kind !== SyntaxKind.ImportDeclaration &&
          kind !== SyntaxKind.ExportDeclaration && kind !== SyntaxKind.ExportAssignment && kind !== SyntaxKind.InterfaceDeclaration &&
          kind !== SyntaxKind.TypeAliasDeclaration) {
        ctx.warnings.push(`linked module "${dependency.specifier}" has unsupported top-level state at byte ${dependency.ast.starts[node]}`);
        return false;
      }
    }
  }
  return true;
}

function addExportSpecifiers(source: AstTable, child: number, names: Set<string>): void {
  for (let specifier = source.firstChildren[child]; specifier !== -1; specifier = source.nextSiblings[specifier]) {
    if (source.kinds[specifier] !== SyntaxKind.ExportSpecifier) continue;
    const imported = source.firstChildren[specifier];
    if (imported === -1) continue;
    names.add(readUtf8(
      source.source,
      source.starts[source.nextSiblings[imported] === -1 ? imported : source.nextSiblings[imported]],
      nodeLength(source, source.nextSiblings[imported] === -1 ? imported : source.nextSiblings[imported]),
    ));
  }
}

function addNamedExports(source: AstTable, node: number, names: Set<string>): void {
  for (let child = source.firstChildren[node]; child !== -1; child = source.nextSiblings[child]) {
    if (source.kinds[child] === SyntaxKind.NamedExports) addExportSpecifiers(source, child, names);
  }
}

function exportedNames(source: AstTable): Set<string> {
  const names = new Set<string>();
  for (let node = source.firstChildren[0]; node !== -1; node = source.nextSiblings[node]) {
    const kind = source.kinds[node];
    if (kind === SyntaxKind.ExportDeclaration) {
      addNamedExports(source, node, names);
      continue;
    }
    if (kind !== SyntaxKind.FunctionDeclaration && kind !== SyntaxKind.VariableStatement && kind !== SyntaxKind.ClassDeclaration) continue;
    if ((source.flags[node] & AST_FLAG_EXPORTED) === 0) continue;
    const declaration = kind === SyntaxKind.VariableStatement ? source.firstChildren[node] : node;
    const name = declaration === -1 ? -1 : source.firstChildren[declaration];
    if (name !== -1 && source.kinds[name] === SyntaxKind.Identifier)
      names.add(readUtf8(source.source, source.starts[name], nodeLength(source, name)));
  }
  return names;
}

function sourceIdFor(source: AstTable, entry: AstTable, entryId: string | undefined, dependencies: LinkedSource[]): string | undefined {
  if (source === entry) return entryId;
  return dependencies.find((dependency) => dependency.ast === source)?.sourceId;
}

function linkedDependency(source: AstTable, specifier: string, entry: AstTable, entryId: string | undefined, dependencies: LinkedSource[], imports: LinkedImport[] | undefined): LinkedSource | undefined {
  return resolveLinkedSource(sourceIdFor(source, entry, entryId, dependencies), specifier, dependencies, imports);
}

function exportsFor(source: AstTable, specifier: string, entry: AstTable, entryId: string | undefined, dependencies: LinkedSource[], imports: LinkedImport[] | undefined): Set<string> | undefined {
  return linkedDependency(source, specifier, entry, entryId, dependencies, imports)
    ? exportedNames((linkedDependency(source, specifier, entry, entryId, dependencies, imports) as LinkedSource).ast)
    : undefined;
}

function importBinding(source: AstTable, child: number): { imported: string; local: string } {
  const imported = source.firstChildren[child];
  const local = source.nextSiblings[imported];
  return {
    imported: readUtf8(source.source, source.starts[imported], nodeLength(source, imported)),
    local: local === -1
      ? readUtf8(source.source, source.starts[imported], nodeLength(source, imported))
      : readUtf8(source.source, source.starts[local], nodeLength(source, local)),
  };
}

function importInfo(source: AstTable, node: number): { spec: string; namespace: string | undefined; bindings: { imported: string; local: string }[] } {
  let spec = "";
  let namespace: string | undefined;
  const bindings: { imported: string; local: string }[] = [];
  for (let child = source.firstChildren[node]; child !== -1; child = source.nextSiblings[child]) {
    if (source.kinds[child] === SyntaxKind.StringLiteral) {
      spec = readUtf8(source.source, source.starts[child], nodeLength(source, child)).slice(1, -1);
    } else if (source.kinds[child] === SyntaxKind.NamespaceImport) {
      const local = source.firstChildren[child];
      if (local !== -1) namespace = readUtf8(source.source, source.starts[local], nodeLength(source, local));
    } else if (source.kinds[child] === SyntaxKind.ImportSpecifier) {
      bindings.push(importBinding(source, child));
    }
  }
  return { spec, namespace, bindings };
}

// Link named imports between source source tables when every dependency has
// function-only module scope. Runtime module state and re-exports need a real
// module storage model and are rejected here instead of being flattened.
export function generateModules(entry: AstTable, dependencies: LinkedSource[], ctx: CompilerContext, entryId?: string, imports?: LinkedImport[]): CompilerContext {
  ctx.moduleEntryId = entryId;
  ctx.moduleImports = imports ?? [];
  return generateModulesInternal(entry, dependencies, ctx);
}

type ImportInfo = {
  spec: string;
  namespace: string | undefined;
  bindings: { imported: string; local: string }[];
};

function checkImportBindings(info: ImportInfo, exports: Set<string>, importer: string, ctx: CompilerContext): boolean {
  for (const binding of info.bindings) {
    if (!exports.has(binding.imported)) {
      ctx.warnings.push(`linked module "${info.spec}" imported by "${importer}" does not export function "${binding.imported}"`);
      return false;
    }
  }
  return true;
}

function checkImportAtNode(source: AstTable, node: number, entry: AstTable, dependencies: LinkedSource[], ctx: CompilerContext): boolean {
  const info = importInfo(source, node);
  if (ctx.ignoredImports.includes(info.spec)) return true;
  if (info.namespace) {
    if (!exportsFor(source, info.spec, entry, ctx.moduleEntryId, dependencies, ctx.moduleImports) &&
        !ctx.modules.some((module) => module.specifier === info.spec)) {
      ctx.warnings.push(`source selfhost cannot resolve linked namespace module "${info.spec}"`);
      return false;
    }
    const exports = exportsFor(source, info.spec, entry, ctx.moduleEntryId, dependencies, ctx.moduleImports);
    if (exports) ctx.namespaceImports.set(info.namespace, { spec: info.spec, exports });
  }
  if (info.bindings.length === 0) return true;
  if (!exportsFor(source, info.spec, entry, ctx.moduleEntryId, dependencies, ctx.moduleImports)) {
    if (ctx.modules.some((module) => module.specifier === info.spec)) return true;
    ctx.warnings.push(`source selfhost cannot resolve linked module "${info.spec}" imported by "${sourceIdFor(source, entry, ctx.moduleEntryId, dependencies) ?? "<entry>"}"`);
    return false;
  }
  return checkImportBindings(
    info,
    exportsFor(source, info.spec, entry, ctx.moduleEntryId, dependencies, ctx.moduleImports) as Set<string>,
    sourceIdFor(source, entry, ctx.moduleEntryId, dependencies) ?? "<entry>",
    ctx,
  );
}

function checkNamespaceProperty(source: AstTable, node: number, ctx: CompilerContext): boolean {
  const receiver = source.firstChildren[node];
  const property = receiver === -1 ? -1 : source.nextSiblings[receiver];
  if (receiver === -1 || property === -1 || source.kinds[receiver] !== SyntaxKind.Identifier) return true;
  const namespace = ctx.namespaceImports.get(readUtf8(source.source, source.starts[receiver], nodeLength(source, receiver)));
  if (!namespace) return true;
  if (!namespace.exports.has(readUtf8(source.source, source.starts[property], nodeLength(source, property)))) {
    ctx.warnings.push(`linked module "${namespace.spec}" does not export namespace member "${readUtf8(source.source, source.starts[property], nodeLength(source, property))}"`);
    return false;
  }
  return true;
}

function checkNamespaceMembers(source: AstTable, ctx: CompilerContext): boolean {
  for (let node = 0; node < source.kinds.length; node++) {
    if (source.kinds[node] === SyntaxKind.PropertyAccessExpression && !checkNamespaceProperty(source, node, ctx)) return false;
  }
  return true;
}

function checkImports(source: AstTable, entry: AstTable, dependencies: LinkedSource[], ctx: CompilerContext): boolean {
  ctx.namespaceImports.clear();
  for (let node = source.firstChildren[0]; node !== -1; node = source.nextSiblings[node]) {
    if (source.kinds[node] === SyntaxKind.ImportDeclaration && !checkImportAtNode(source, node, entry, dependencies, ctx)) return false;
  }
  return checkNamespaceMembers(source, ctx);
}

function eraseTypeIdentifiers(source: AstTable, node: number, ctx: CompilerContext): void {
  if (source.kinds[node] === SyntaxKind.Identifier) {
    const text = readUtf8(source.source, source.starts[node], nodeLength(source, node));
    const count = ctx.moduleIdentifierCounts.get(text) ?? 0;
    if (count <= 1) ctx.moduleIdentifierCounts.delete(text);
    else ctx.moduleIdentifierCounts.set(text, count - 1);
  }
  for (let child = source.firstChildren[node]; child !== -1; child = source.nextSiblings[child])
    eraseTypeIdentifiers(source, child, ctx);
}

function isUnreferencedConst(source: AstTable, node: number, ctx: CompilerContext): boolean {
  if (source.kinds[node] !== SyntaxKind.VariableStatement ||
      (source.flags[node] & AST_FLAG_CONST) === 0) return false;
  const name = source.firstChildren[source.firstChildren[node]];
  if (name === -1 || source.kinds[name] !== SyntaxKind.Identifier) return false;
  const text = readUtf8(source.source, source.starts[name], nodeLength(source, name));
  // CmpOp/BinOp runtime objects are retained for the public TypeScript API;
  // the compiler imports their types only and lowers through scalar IDs.
  if (text === "CmpOp" || text === "BinOp" || text === "syntaxKindNames") return true;
  return (ctx.moduleIdentifierCounts.get(text) ?? 0) <= 1;
}

function generateModulesInternal(entry: AstTable, dependencies: LinkedSource[], ctx: CompilerContext): CompilerContext {
  if (!validateLinkedDependencies(dependencies, ctx)) return ctx;


  if (!checkImports(entry, entry, dependencies, ctx)) return ctx;
  for (const dependency of dependencies) {
    if (!checkImports(dependency.ast, entry, dependencies, ctx)) return ctx;
  }


  ctx.localModuleImportTables.length = 0;
  ctx.localModuleImportSpecs.length = 0;
  for (const source of [entry, ...dependencies.map((dependency) => dependency.ast)]) {
    for (let node = source.firstChildren[0]; node !== -1; node = source.nextSiblings[node]) {
      if (source.kinds[node] !== SyntaxKind.ImportDeclaration) continue;
      const info = importInfo(source, node);
      if (!linkedDependency(source, info.spec, entry, ctx.moduleEntryId, dependencies, ctx.moduleImports)) continue;
      ctx.localModuleImportTables.push(source);
      ctx.localModuleImportSpecs.push(info.spec);
    }
  }
  ctx.localImportNames.length = 0;
  registerPluginFunctions(ctx);
  resetTables(ctx);

  collectFunctions(entry, ctx);
  for (const dependency of dependencies) collectFunctions(dependency.ast, ctx, true);

  // Give each local import binding an entry in the function table. This keeps
  // call-site lookup name-based while allowing an imported function to have a
  // different local name (for example, { original as alias }).
  ctx.moduleSources = [entry, ...dependencies.map((dependency) => dependency.ast)];
  ctx.moduleIdentifierCounts.clear();
  for (const source of ctx.moduleSources) {
    for (let node = 0; node < source.kinds.length; node++) {
      if (source.kinds[node] !== SyntaxKind.Identifier) continue;
      const name = readUtf8(source.source, source.starts[node], nodeLength(source, node));
      ctx.moduleIdentifierCounts.set(name, (ctx.moduleIdentifierCounts.get(name) ?? 0) + 1);
    }
  }
  // Type aliases and interfaces are erased; none of their identifiers are
  // runtime references to same-named const values.
  for (const source of ctx.moduleSources) {
    for (let node = source.firstChildren[0]; node !== -1; node = source.nextSiblings[node]) {
      if (source.kinds[node] === SyntaxKind.TypeAliasDeclaration ||
          source.kinds[node] === SyntaxKind.InterfaceDeclaration)
        eraseTypeIdentifiers(source, node, ctx);
    }
  }
  ctx.materializedConstants.clear();
  // Fold numeric constant expressions into the constant table so module
  // flags and masks do not consume persistent variable registers.
  const numericConstant = (source: AstTable, index: number): number | undefined => {
    const kind = source.kinds[index];
    if (kind === SyntaxKind.NumericLiteral) {
      const value = Number(readUtf8(source.source, source.starts[index], nodeLength(source, index)).replace(/_/g, ""));
      return Number.isFinite(value) ? value : undefined;
    }
    if (kind === SyntaxKind.Identifier) {
      const id = readIntern(readUtf8(source.source, source.starts[index], nodeLength(source, index)), ctx);
      return readNumericConstant(id, ctx);
    }
    if (kind === SyntaxKind.ParenthesizedExpression)
      return numericConstant(source, source.firstChildren[index]);
    if (kind === SyntaxKind.PrefixUnaryExpression) {
      const value = numericConstant(source, source.firstChildren[index]);
      if (value === undefined) return undefined;
      const operator = operatorText(source, index);
      if (operator === "+") return value;
      if (operator === "-") return -value;
      if (operator === "~") return ~value;
      return undefined;
    }
    if (kind === SyntaxKind.BinaryExpression) {
      const left = source.firstChildren[index];
      const right = source.nextSiblings[left];
      const a = numericConstant(source, left);
      const b = numericConstant(source, right);
      if (a === undefined || b === undefined) return undefined;
      switch (operatorText(source, index)) {
        case "+": return a + b;
        case "-": return a - b;
        case "*": return a * b;
        case "/": return a / b;
        case "%": return a % b;
        case "|": return a | b;
        case "&": return a & b;
        case "^": return a ^ b;
        case "<<": return a << b;
        case ">>": return a >> b;
        case ">>>": return a >>> b;
        default: return undefined;
      }
    }
    return undefined;
  };
  // Numeric module constants live in the constant table, not the six
  // callee-saved variable registers. This keeps private constants independent
  // of the number of linked modules.
  for (const source of ctx.moduleSources) {
    for (let node = source.firstChildren[0]; node !== -1; node = source.nextSiblings[node]) {
      if (source.kinds[node] !== SyntaxKind.VariableStatement ||
          (source.flags[node] & AST_FLAG_CONST) === 0 || isUnreferencedConst(source, node, ctx)) continue;
      const declaration = source.firstChildren[node];
      const name = declaration === -1 ? -1 : source.firstChildren[declaration];
      const initializer = name === -1 ? -1 : source.nextSiblings[name];
      if (declaration === -1 || source.nextSiblings[declaration] !== -1 ||
          name === -1 || source.kinds[name] !== SyntaxKind.Identifier || initializer === -1) continue;
      const value = numericConstant(source, initializer);
      if (value === undefined) continue;
      const id = writeIntern(readUtf8(source.source, source.starts[name], nodeLength(source, name)), ctx);
      const existing = ctx.constantIds.indexOf(id);
      if (existing === -1) {
        ctx.constantIds.push(id);
        ctx.constantValues.push(value);
      } else ctx.constantValues[existing] = value;
      let nodes = ctx.materializedConstants.get(source);
      if (!nodes) ctx.materializedConstants.set(source, nodes = new Set<number>());
      nodes.add(node);
    }
  }
  ctx.namespaceImportIds.length = 0;
  ctx.namespaceImportStarts.length = 0;
  ctx.namespaceImportCounts.length = 0;
  ctx.namespaceImportMemberIds.length = 0;
  ctx.namespaceImportFunctions.length = 0;
  ctx.namespaceConstantIds.length = 0;
  ctx.namespaceConstantStarts.length = 0;
  ctx.namespaceConstantCounts.length = 0;
  ctx.namespaceConstantMemberIds.length = 0;
  ctx.namespaceConstantValueIds.length = 0;
  for (const source of ctx.moduleSources) {
    for (let node = source.firstChildren[0]; node !== -1; node = source.nextSiblings[node]) {
      if (source.kinds[node] !== SyntaxKind.ImportDeclaration) continue;
      const info = importInfo(source, node);
      const dependency = linkedDependency(source, info.spec, entry, ctx.moduleEntryId, dependencies, ctx.moduleImports);
      if (!dependency) continue;
      if (info.namespace) {
        const exports = exportsFor(source, info.spec, entry, ctx.moduleEntryId, dependencies, ctx.moduleImports) ?? new Set<string>();
        ctx.namespaceImportIds.push(writeIntern(info.namespace, ctx));
        ctx.namespaceImportStarts.push(ctx.namespaceImportMemberIds.length);
        let count = 0;
        for (const member of exports) {
          const target = funcIndex(member, ctx);
          if (target === -1) continue;
          ctx.namespaceImportMemberIds.push(writeIntern(member, ctx));
          ctx.namespaceImportFunctions.push(target);
          count++;
        }
        ctx.namespaceImportCounts.push(count);
      }
      for (const binding of info.bindings) {
        const importedId = readIntern(binding.imported, ctx);
        const localId = writeIntern(binding.local, ctx);
        const constant = readNumericConstant(importedId, ctx);
        if (constant !== undefined) {
          if (localId !== importedId) {
            ctx.constantIds.push(localId);
            ctx.constantValues.push(constant);
          }
          continue;
        }
        const target = ctx.funcNames.indexOf(importedId);
        if (target === -1) continue;
        if (localId === importedId || ctx.funcNames.includes(localId)) continue;
        ctx.funcNames.push(localId);
        // Imported aliases share the original function body and therefore its
        // frame-capacity estimate. Keep every parallel function table aligned.
        ctx.funcLocalCounts.push(ctx.funcLocalCounts[target] ?? 0);
        const paramStart = ctx.funcParamStarts[target];
        const paramCount = ctx.funcParamCounts[target];
        ctx.funcParamStarts.push(ctx.funcParamNames.length);
        ctx.funcParamCounts.push(paramCount);
        for (let i = 0; i < paramCount; i++)
          ctx.funcParamNames.push(ctx.funcParamNames[paramStart + i]);
        ctx.funcStmts.push(ctx.funcStmts[target]);
        ctx.funcSources.push(ctx.funcSources[target]);
        ctx.funcOffsets.push(-1);
        ctx.funcReturnLayouts.push(ctx.funcReturnLayouts[target] ?? -1);
        ctx.funcReturnParamIndices.push(ctx.funcReturnParamIndices[target] ?? -1);
      }
    }
  }

  for (let i = 0; i < ctx.funcNames.length; i++) {
    const previous = ctx.funcNames.indexOf(ctx.funcNames[i]);
    if (previous !== i) {
      const name = readInternText(ctx.funcNames[i], ctx);
      const firstSource = sourceIdFor(ctx.funcSources[previous] as AstTable, entry, ctx.moduleEntryId, dependencies) ?? "<entry>";
      const secondSource = sourceIdFor(ctx.funcSources[i] as AstTable, entry, ctx.moduleEntryId, dependencies) ?? "<entry>";
      // Multiple import edges may expose the same source identity. The first
      // function-table entry remains canonical; do not reject that duplicate.
      if (firstSource === secondSource) continue;
      ctx.warnings.push(`linked modules declare function "${name}" in both "${firstSource}" and "${secondSource}"`);
      return ctx;
    }
  }

  const visitTopLevel = (source: AstTable, importsOnly: boolean): void => {
    for (let node = source.firstChildren[0]; node !== -1; node = source.nextSiblings[node]) {
      const kind = source.kinds[node];
      if (kind === SyntaxKind.FunctionDeclaration || kind === SyntaxKind.ExportDeclaration || kind === SyntaxKind.ExportAssignment || kind === SyntaxKind.ClassDeclaration) continue;
      if (kind === SyntaxKind.ImportDeclaration && ctx.ignoredImports.includes(importInfo(source, node).spec)) continue;
      if (kind === SyntaxKind.VariableStatement &&
          (ctx.materializedConstants.get(source)?.has(node) || isUnreferencedConst(source, node, ctx))) continue;
      if (importsOnly && kind !== SyntaxKind.ImportDeclaration) continue;
      const warningStart = ctx.warnings.length;
      visit(node, source, ctx);
      const sourceId = sourceIdFor(source, entry, ctx.moduleEntryId, dependencies) ?? "<entry>";
      for (let warning = warningStart; warning < ctx.warnings.length; warning++)
        ctx.warnings[warning] = `${sourceId}: ${ctx.warnings[warning]}`;
    }
  };
  // Materialise dependency constants before compiling entry expressions that
  // may reference them. Only the validated single numeric const form reaches here.
  for (const dependency of dependencies) {
    for (let node = dependency.ast.firstChildren[0]; node !== -1; node = dependency.ast.nextSiblings[node])
      if (dependency.ast.kinds[node] === SyntaxKind.VariableStatement &&
          !ctx.materializedConstants.get(dependency.ast)?.has(node) &&
          !isUnreferencedConst(dependency.ast, node, ctx)) visit(node, dependency.ast, ctx);
  }
  // Namespace constants share the same register-backed storage as named imports.
  for (const source of ctx.moduleSources) {
    for (let node = source.firstChildren[0]; node !== -1; node = source.nextSiblings[node]) {
      if (source.kinds[node] !== SyntaxKind.ImportDeclaration) continue;
      const info = importInfo(source, node);
      if (!info.namespace) continue;
      const exports = exportsFor(source, info.spec, entry, ctx.moduleEntryId, dependencies, ctx.moduleImports) ?? new Set<string>();
      ctx.namespaceConstantIds.push(writeIntern(info.namespace, ctx));
      ctx.namespaceConstantStarts.push(ctx.namespaceConstantMemberIds.length);
      let count = 0;
      for (const member of exports) {
        if (funcIndex(member, ctx) !== -1) continue;
        const id = readIntern(member, ctx);
        if (id === -1 || (readNameId(id, ctx) === undefined && readNumericConstant(id, ctx) === undefined)) continue;
        ctx.namespaceConstantMemberIds.push(writeIntern(member, ctx));
        ctx.namespaceConstantValueIds.push(id);
        count++;
      }
      ctx.namespaceConstantCounts.push(count);
    }
  }
  visitTopLevel(entry, false);
  for (const dependency of dependencies) visitTopLevel(dependency.ast, true);

  for (const id of ctx.localImportNames) {
    const name = readInternText(id, ctx);
    if (name === "Bytes") continue;
    if (!ctx.funcNames.includes(id) && readNameId(id, ctx) === undefined && readNumericConstant(id, ctx) === undefined) {
      ctx.warnings.push(`source linked import "${name}" is not a linked function or constant`);
    }
  }
  functionBlobs(0, entry, (index, source, state) => {
    const warningStart = state.warnings.length;
    visit(index, source, state);
    const sourceId = sourceIdFor(source as AstTable, entry, ctx.moduleEntryId, dependencies) ?? "<entry>";
    for (let warning = warningStart; warning < state.warnings.length; warning++)
      state.warnings[warning] = `${sourceId}: ${state.warnings[warning]}`;
  }, ctx);
  return ctx;
}
