import { readUtf8 } from "../name";
import { SyntaxKind } from "../parser/syntax";
import type { AstTable } from "../parser/ast";
import { nodeLength } from "../parser/ast";

/**
 * Decode the escape sequences in a JavaScript string literal. Import and
 * export specifiers use the literal's cooked value, not its source spelling.
 */
function hexDigit(byte: number): number {
  if (byte >= 48 && byte <= 57) return byte - 48;
  if (byte >= 65 && byte <= 70) return byte - 55;
  if (byte >= 97 && byte <= 102) return byte - 87;
  return -1;
}

function hexValue(bytes: AstTable["source"], start: number, length: number): number {
  let value = 0;
  for (let index = 0; index < length; index++) {
    const digit = hexDigit(bytes.getUint8(start + index));
    if (digit < 0) return -1;
    value = value * 16 + digit;
  }
  return value;
}

export function decodeStringLiteral(source: AstTable, node: number): string {
  const bytes = source.source;
  const literalStart = source.starts[node];
  const literalLength = nodeLength(source, node);
  const quote = bytes.getUint8(literalStart);
  if (literalLength < 2 || (quote !== 34 && quote !== 39) ||
      bytes.getUint8(literalStart + literalLength - 1) !== quote)
    return readUtf8(bytes, literalStart, literalLength);

  const contentStart = literalStart + 1;
  const contentEnd = literalStart + literalLength - 1;
  let segmentStart = contentStart;
  let value = "";
  for (let at = contentStart; at < contentEnd; at++) {
    if (bytes.getUint8(at) !== 92) continue;
    if (at > segmentStart)
      value += readUtf8(bytes, segmentStart, at - segmentStart);
    at++;
    if (at >= contentEnd) break;
    const escaped = bytes.getUint8(at);
    if (escaped === 98) value += "\b";
    else if (escaped === 102) value += "\f";
    else if (escaped === 110) value += "\n";
    else if (escaped === 114) value += "\r";
    else if (escaped === 116) value += "\t";
    else if (escaped === 118) value += "\v";
    else if (escaped === 48) value += "\0";
    else if (escaped === 10) {
      segmentStart = at + 1;
      continue;
    } else if (escaped === 13) {
      if (bytes.getUint8(at + 1) === 10) at++;
    } else if (escaped === 0xe2 && bytes.getUint8(at + 1) === 0x80 &&
        (bytes.getUint8(at + 2) === 0xa8 || bytes.getUint8(at + 2) === 0xa9)) {
      at += 2;
    } else if (escaped === 120) {
      const point = hexValue(bytes, at + 1, 2);
      if (point < 0) value += "x";
      else {
        value += String.fromCharCode(point);
        at += 2;
      }
    } else if (escaped === 117) {
      if (bytes.getUint8(at + 1) === 123) {
        let close = at + 2;
        while (close < contentEnd && bytes.getUint8(close) !== 125) close++;
        const digits = close - at - 2;
        const point = digits >= 1 && digits <= 6 ? hexValue(bytes, at + 2, digits) : -1;
        if (point >= 0 && point <= 0x10ffff) {
          if (point <= 0xffff) value += String.fromCharCode(point);
          else {
            const adjusted = point - 0x10000;
            value += String.fromCharCode(0xd800 + (adjusted >> 10));
            value += String.fromCharCode(0xdc00 + (adjusted & 0x3ff));
          }
          at = close;
        } else value += "u";
      } else {
        const point = hexValue(bytes, at + 1, 4);
        if (point < 0) value += "u";
        else {
          value += String.fromCharCode(point);
          at += 4;
        }
      }
    } else {
      value += readUtf8(bytes, at, 1);
    }
    segmentStart = at + 1;
  }
  if (segmentStart < contentEnd)
    value += readUtf8(bytes, segmentStart, contentEnd - segmentStart);
  return value;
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
    for (const entry of imports) {
      if (entry.importerId !== sourceId || entry.specifier !== specifier) continue;
      // Repeated identical import records describe the same graph edge.
      // Only conflicting targets make this specifier ambiguous.
      if (hasImportEdge && importedSourceId !== entry.sourceId) return undefined;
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

function isSelfhostIgnoredSpecifier(specifier: string): boolean {
  return specifier === "./parser/typescript" || specifier === "./plugins/index" || specifier === "typescript";
}

export function moduleImportCount(source: AstTable, selfhost = false): number {
  let count = 0;
  for (let node = source.firstChildren[0]; node !== -1; node = source.nextSiblings[node]) {
    if (source.kinds[node] !== SyntaxKind.ImportDeclaration &&
        source.kinds[node] !== SyntaxKind.ExportDeclaration) continue;
    for (let child = source.firstChildren[node]; child !== -1; child = source.nextSiblings[child]) {
      if (source.kinds[child] !== SyntaxKind.StringLiteral) continue;
      const literal = readUtf8(source.source, source.starts[child], nodeLength(source, child));
      const specifier = decodeStringLiteral(source, child);
      if (!selfhost || !isSelfhostIgnoredSpecifier(specifier)) count++;
      break;
    }
  }
  return count;
}

export function moduleImportAt(source: AstTable, index: number, selfhost = false): string | undefined {
  if (!Number.isSafeInteger(index) || index < 0) return undefined;
  let current = 0;
  for (let node = source.firstChildren[0]; node !== -1; node = source.nextSiblings[node]) {
    if (source.kinds[node] !== SyntaxKind.ImportDeclaration &&
        source.kinds[node] !== SyntaxKind.ExportDeclaration) continue;
    for (let child = source.firstChildren[node]; child !== -1; child = source.nextSiblings[child]) {
      if (source.kinds[child] !== SyntaxKind.StringLiteral) continue;
      const literal = readUtf8(source.source, source.starts[child], nodeLength(source, child));
      const specifier = decodeStringLiteral(source, child);
      if (!selfhost || !isSelfhostIgnoredSpecifier(specifier)) {
        if (current === index) return specifier;
        current++;
      }
      break;
    }
  }
  return undefined;
}

export function moduleImports(source: AstTable, selfhost = false): string[] {
  const specifiers: string[] = [];
  for (let node = source.firstChildren[0]; node !== -1; node = source.nextSiblings[node]) {
    if (source.kinds[node] !== SyntaxKind.ImportDeclaration &&
        source.kinds[node] !== SyntaxKind.ExportDeclaration) continue;
    for (let child = source.firstChildren[node]; child !== -1; child = source.nextSiblings[child]) {
      if (source.kinds[child] !== SyntaxKind.StringLiteral) continue;
      const literal = readUtf8(source.source, source.starts[child], nodeLength(source, child));
      const specifier = decodeStringLiteral(source, child);
      if (selfhost && isSelfhostIgnoredSpecifier(specifier)) break;
      specifiers.push(specifier);
      break;
    }
  }
  return specifiers;
}
