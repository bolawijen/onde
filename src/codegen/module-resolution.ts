import { SyntaxKind } from "../parser/syntax";
import type { AstTable } from "../parser/ast";
import { astLiteralIsValid, astLiteralText } from "../parser/ast";

/** Import/export specifiers use the cooked literal payload stored by the parser. */
export function decodeStringLiteral(source: AstTable, node: number): string {
  if (source.kinds[node] !== SyntaxKind.StringLiteral || !astLiteralIsValid(source, node))
    return "";
  return astLiteralText(source, node);
}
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
    for (let __importIndex = 0; __importIndex < imports.length; __importIndex++) {
      const entry = imports[__importIndex];
      if (entry.importerId !== sourceId || entry.specifier !== specifier) continue;
      // Repeated identical import records describe the same graph edge.
      // Only conflicting targets make this specifier ambiguous.
      if (hasImportEdge && importedSourceId !== entry.sourceId) return undefined;
      importedSourceId = entry.sourceId;
      hasImportEdge = true;
    }
    if (hasImportEdge) {
      let resolved: LinkedSource | undefined;
      for (let __dependencyIndex1 = 0; __dependencyIndex1 < dependencies.length; __dependencyIndex1++) {
        const dependency = dependencies[__dependencyIndex1];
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
    for (let __dependencyIndex2 = 0; __dependencyIndex2 < dependencies.length; __dependencyIndex2++) {
        const dependency = dependencies[__dependencyIndex2];
      if (dependency.importerId !== sourceId || dependency.specifier !== specifier) continue;
      if (resolved !== undefined) return undefined;
      resolved = dependency;
    }
    if (resolved !== undefined) return resolved;
  }
  let fallback: LinkedSource | undefined;
  for (let __dependencyIndex3 = 0; __dependencyIndex3 < dependencies.length; __dependencyIndex3++) {
        const dependency = dependencies[__dependencyIndex3];
    if (dependency.importerId !== undefined || dependency.sourceId !== undefined || dependency.specifier !== specifier) continue;
    if (fallback !== undefined) return undefined;
    fallback = dependency;
  }
  return fallback;
}

function isSelfhostIgnoredSpecifier(specifier: string): boolean {
  return specifier === "./parser/typescript" || specifier === "./plugins/index" || specifier === "typescript";
}

export function moduleImportCount(source: AstTable): number {
  let count = 0;
  for (let node = source.firstChildren[0]; node !== -1; node = source.nextSiblings[node]) {
    if (source.kinds[node] !== SyntaxKind.ImportDeclaration &&
        source.kinds[node] !== SyntaxKind.ExportDeclaration) continue;
    for (let child = source.firstChildren[node]; child !== -1; child = source.nextSiblings[child]) {
      if (source.kinds[child] !== SyntaxKind.StringLiteral) continue;
      const specifier = decodeStringLiteral(source, child);
      if (!isSelfhostIgnoredSpecifier(specifier)) count++;
      break;
    }
  }
  return count;
}

export function moduleImportAt(source: AstTable, index: number): string | undefined {
  if (!Number.isSafeInteger(index) || index < 0) return undefined;
  let current = 0;
  for (let node = source.firstChildren[0]; node !== -1; node = source.nextSiblings[node]) {
    if (source.kinds[node] !== SyntaxKind.ImportDeclaration &&
        source.kinds[node] !== SyntaxKind.ExportDeclaration) continue;
    for (let child = source.firstChildren[node]; child !== -1; child = source.nextSiblings[child]) {
      if (source.kinds[child] !== SyntaxKind.StringLiteral) continue;
      const specifier = decodeStringLiteral(source, child);
      if (!isSelfhostIgnoredSpecifier(specifier)) {
        if (current === index) return specifier;
        current++;
      }
      break;
    }
  }
  return undefined;
}

export function moduleImports(source: AstTable): string[] {
  const specifiers: string[] = [];
  for (let node = source.firstChildren[0]; node !== -1; node = source.nextSiblings[node]) {
    if (source.kinds[node] !== SyntaxKind.ImportDeclaration &&
        source.kinds[node] !== SyntaxKind.ExportDeclaration) continue;
    for (let child = source.firstChildren[node]; child !== -1; child = source.nextSiblings[child]) {
      if (source.kinds[child] !== SyntaxKind.StringLiteral) continue;
      const specifier = decodeStringLiteral(source, child);
      if (isSelfhostIgnoredSpecifier(specifier)) break;
      specifiers.push(specifier);
      break;
    }
  }
  return specifiers;
}
