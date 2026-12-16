import { readUtf8 } from "../name";
import { SyntaxKind } from "../parser/syntax";
import type { AstTable } from "../parser/ast";
import { AST_FLAG_DEFAULT_EXPORT, AST_FLAG_EXPORTED, nodeLength } from "../parser/ast";
import type { CompilerContext } from "./context";

function addVariableExportNames(source: AstTable, statement: number, names: Set<string>): void {
  for (let child = source.firstChildren[statement]; child !== -1; child = source.nextSiblings[child]) {
    let declaration = child;
    const list = source.kinds[child] === SyntaxKind.VariableDeclarationList;
    if (list) declaration = source.firstChildren[child];
    else if (source.kinds[child] !== SyntaxKind.VariableDeclaration) continue;
    for (; declaration !== -1; declaration = source.nextSiblings[declaration]) {
      if (source.kinds[declaration] !== SyntaxKind.VariableDeclaration) continue;
      const name = source.firstChildren[declaration];
      if (name !== -1 && source.kinds[name] === SyntaxKind.Identifier)
        names.add(readUtf8(source.source, source.starts[name], nodeLength(source, name)));
      if (!list) break;
    }
  }
}

function addUniqueExport(name: string, seen: Set<string>, specifier: string, ctx: CompilerContext): boolean {
  if (!seen.has(name)) {
    seen.add(name);
    return true;
  }
  ctx.warnings.add(`linked module "${specifier}" declares duplicate export "${name}"`);
  return false;
}

function validateVariableExportNames(
  source: AstTable, statement: number, seen: Set<string>, specifier: string, ctx: CompilerContext,
): boolean {
  for (let child = source.firstChildren[statement]; child !== -1; child = source.nextSiblings[child]) {
    let declaration = child;
    const list = source.kinds[child] === SyntaxKind.VariableDeclarationList;
    if (list) declaration = source.firstChildren[child];
    else if (source.kinds[child] !== SyntaxKind.VariableDeclaration) continue;
    for (; declaration !== -1; declaration = source.nextSiblings[declaration]) {
      if (source.kinds[declaration] !== SyntaxKind.VariableDeclaration) continue;
      const name = source.firstChildren[declaration];
      if (name !== -1 && source.kinds[name] === SyntaxKind.Identifier &&
          !addUniqueExport(readUtf8(source.source, source.starts[name], nodeLength(source, name)), seen, specifier, ctx))
        return false;
      if (!list) break;
    }
  }
  return true;
}

export function validateUniqueExports(source: AstTable, specifier: string, ctx: CompilerContext): boolean {
  const seen = new Set<string>();


  for (let node = source.firstChildren[0]; node !== -1; node = source.nextSiblings[node]) {
    const kind = source.kinds[node];
    if (kind === SyntaxKind.ExportAssignment) {
      if (!addUniqueExport("default", seen, specifier, ctx)) return false;
      continue;
    }
    if (kind === SyntaxKind.ExportDeclaration) {
      for (let child = source.firstChildren[node]; child !== -1; child = source.nextSiblings[child]) {
        if (source.kinds[child] === SyntaxKind.NamespaceExport) {
          const name = source.firstChildren[child];
          if (name !== -1 && !addUniqueExport(readUtf8(source.source, source.starts[name], nodeLength(source, name)), seen, specifier, ctx)) return false;
          continue;
        }
        if (source.kinds[child] !== SyntaxKind.NamedExports) continue;
        for (let item = source.firstChildren[child]; item !== -1; item = source.nextSiblings[item]) {
          if (source.kinds[item] !== SyntaxKind.ExportSpecifier) continue;
          const imported = source.firstChildren[item];
          if (imported === -1) continue;
          const exported = source.nextSiblings[imported] === -1 ? imported : source.nextSiblings[imported];
          if (!addUniqueExport(readUtf8(source.source, source.starts[exported], nodeLength(source, exported)), seen, specifier, ctx)) return false;
        }
      }
      continue;
    }
    if (kind !== SyntaxKind.FunctionDeclaration && kind !== SyntaxKind.VariableStatement &&
        kind !== SyntaxKind.ClassDeclaration) continue;
    if ((source.flags[node] & AST_FLAG_DEFAULT_EXPORT) !== 0) {
      if (!addUniqueExport("default", seen, specifier, ctx)) return false;
      continue;
    }
    if ((source.flags[node] & AST_FLAG_EXPORTED) === 0) continue;
    if (kind === SyntaxKind.VariableStatement) {
      if (!validateVariableExportNames(source, node, seen, specifier, ctx)) return false;
      continue;
    }
    const name = source.firstChildren[node];
    if (name !== -1 && source.kinds[name] === SyntaxKind.Identifier &&
        !addUniqueExport(readUtf8(source.source, source.starts[name], nodeLength(source, name)), seen, specifier, ctx)) return false;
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

export function exportedNames(source: AstTable): Set<string> {
  const names = new Set<string>();
  for (let node = source.firstChildren[0]; node !== -1; node = source.nextSiblings[node]) {
    const kind = source.kinds[node];
    if (kind === SyntaxKind.ExportAssignment) {
      names.add("default");
      continue;
    }
    if (kind === SyntaxKind.ExportDeclaration) {
      addNamedExports(source, node, names);
      for (let child = source.firstChildren[node]; child !== -1; child = source.nextSiblings[child]) {
        if (source.kinds[child] !== SyntaxKind.NamespaceExport) continue;
        const name = source.firstChildren[child];
        if (name !== -1) names.add(readUtf8(source.source, source.starts[name], nodeLength(source, name)));
      }
      continue;
    }
    if (kind !== SyntaxKind.FunctionDeclaration && kind !== SyntaxKind.VariableStatement && kind !== SyntaxKind.ClassDeclaration) continue;
    if ((source.flags[node] & AST_FLAG_DEFAULT_EXPORT) !== 0) {
      names.add("default");
      continue;
    }
    if ((source.flags[node] & AST_FLAG_EXPORTED) === 0) continue;
    if (kind === SyntaxKind.VariableStatement) {
      addVariableExportNames(source, node, names);
      continue;
    }
    const name = source.firstChildren[node];
    if (name !== -1 && source.kinds[name] === SyntaxKind.Identifier)
      names.add(readUtf8(source.source, source.starts[name], nodeLength(source, name)));
  }
  return names;
}

/** Resolve a public export name to the local declaration it refers to. */
export function exportedLocalName(source: AstTable, name: string): string | undefined {
  // Resolve explicit export aliases before looking up the local declaration.
  // For `export { internal as public }`, the public name is not a local
  // identifier; lowering must bind the imported public name to `internal`.
  for (let node = source.firstChildren[0]; node !== -1; node = source.nextSiblings[node]) {
    const kind = source.kinds[node];
    if ((source.flags[node] & AST_FLAG_DEFAULT_EXPORT) !== 0 && name === "default") {
      const local = source.firstChildren[node];
      if (local !== -1 && source.kinds[local] === SyntaxKind.Identifier)
        return readUtf8(source.source, source.starts[local], nodeLength(source, local));
    }
    if (kind === SyntaxKind.ExportDeclaration) {
      for (let child = source.firstChildren[node]; child !== -1; child = source.nextSiblings[child]) {
        if (source.kinds[child] !== SyntaxKind.NamedExports) continue;
        for (let item = source.firstChildren[child]; item !== -1; item = source.nextSiblings[item]) {
          if (source.kinds[item] !== SyntaxKind.ExportSpecifier) continue;
          const local = source.firstChildren[item];
          if (local === -1) continue;
          const exported = source.nextSiblings[local] === -1 ? local : source.nextSiblings[local];
          if (readUtf8(source.source, source.starts[exported], nodeLength(source, exported)) !== name) continue;
          return readUtf8(source.source, source.starts[local], nodeLength(source, local));
        }
      }
    }
    if (name === "default" && kind === SyntaxKind.ExportAssignment) {
      const expression = source.firstChildren[node];
      if (expression !== -1 && source.kinds[expression] === SyntaxKind.Identifier) {
        return readUtf8(source.source, source.starts[expression], nodeLength(source, expression));
      }
    }
  }
  return name === "default" ? undefined : name;
}
