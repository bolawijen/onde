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
