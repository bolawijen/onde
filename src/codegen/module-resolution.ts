import { readUtf8 } from "../name";
import { SyntaxKind } from "../parser/syntax";
import type { AstTable } from "../parser/ast";
import { nodeLength } from "../parser/ast";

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
  if (sourceId !== undefined && imports !== undefined) {
    let importedSourceId = "";
    let hasImportEdge = false;
    for (const entry of imports) {
      if (entry.importerId !== sourceId || entry.specifier !== specifier) continue;
      if (hasImportEdge) return undefined;
      importedSourceId = entry.sourceId;
      hasImportEdge = true;
    }
    if (hasImportEdge) {
      let resolved: LinkedSource | undefined;
      for (const dependency of dependencies) {
        if (dependency.sourceId !== importedSourceId) continue;
        if (resolved !== undefined) return undefined;
        resolved = dependency;
      }
      return resolved;
    }
    // A supplied graph is authoritative: a missing edge must not fall
    // through to a same-named specifier elsewhere in the dependency list.
    return undefined;
  }
  if (sourceId !== undefined) {
    let resolved: LinkedSource | undefined;
    for (const dependency of dependencies) {
      if (dependency.importerId !== sourceId || dependency.specifier !== specifier) continue;
      if (resolved !== undefined) return undefined;
      resolved = dependency;
    }
    if (resolved !== undefined) return resolved;
  }
  let fallback: LinkedSource | undefined;
  for (const dependency of dependencies) {
    if (dependency.importerId !== undefined || dependency.sourceId !== undefined || dependency.specifier !== specifier) continue;
    if (fallback !== undefined) return undefined;
    fallback = dependency;
  }
  return fallback;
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
