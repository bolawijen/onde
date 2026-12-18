import { Bytes } from "../bytes";
import { SyntaxKind } from "./syntax";
import { readUtf8 } from "../name";

// AST node kinds. Node IDs are row indexes shared by every column; relations
// are integer indexes rather than per-node objects.

export enum AstColumn {
  source = 0,
  kinds = 2,
  firstChildren = 4,
  nextSiblings = 6,
  starts = 7,
  operatorKinds = 8,
  numericValues = 9,
  nameIds = 10,
  literalStarts = 11,
  literalLengths = 12,
  literalValid = 13,
  parameterTypes = 14,
  returnTypes = 15,
  numericLiteralSafeIntegers = 16,
}

export const AST_FLAG_EXPORTED = 1;
export const AST_FLAG_CONST = 2;
export const AST_FLAG_LET = 4;
export const AST_FLAG_VAR = 8;
export const AST_FLAG_OPTIONAL_ACCESS = 16;
export const AST_FLAG_LOGICAL_AND = 32;
export const AST_FLAG_LOGICAL_OR = 64;
export const AST_FLAG_DEFAULT_EXPORT = 128;

export const AST_PARAMETER_UNKNOWN = 0;
export const AST_PARAMETER_BOOLEAN = 1;
export const AST_PARAMETER_NUMBER = 2;
export const AST_PARAMETER_STRING = 3;
export const AST_PARAMETER_UNDEFINED = 4;
export const AST_PARAMETER_BYTES = 5;
export const AST_PARAMETER_ARRAY = 6;
export const AST_PARAMETER_STRING_ARRAY = 7;
export const AST_PARAMETER_LINKED_SOURCE_ARRAY = 8;
export const AST_PARAMETER_AST_TABLE = 9;
export const AST_PARAMETER_LINKED_IMPORT_ARRAY = 10;

export type AstTable = {
  source: Bytes;
  nodeCount: number;
  kinds: Uint16Array;
  firstChildren: Int32Array;
  nextSiblings: Int32Array;
  starts: Uint32Array;
  operatorKinds: Uint16Array;
  numericValues: Float64Array;
  nameIds: Int32Array;
  literalStarts: Uint32Array;
  literalLengths: Uint32Array;
  literalValid: Uint8Array;
  parameterTypes: Uint8Array;
  parameterInitializers: Int32Array;
  returnTypes: Uint8Array;
  literalBytes: Bytes;
  flags: Uint8Array;
  tails: Int32Array | undefined;
  owners: Int32Array;
  ends: Uint32Array;
  building: boolean;
  numericLiteralSafeIntegers: Uint8Array;
}

const identifierTexts: string[] = [];
const identifierTextIds = new Map<string, number>();

/** Assign a process-stable symbol ID to an identifier spelling. */
export function internIdentifierText(value: string): number {
  const existing = identifierTextIds.get(value);
  if (existing !== undefined) return existing;
  const id = identifierTexts.length;
  identifierTexts.push(value);
  identifierTextIds.set(value, id);
  return id;
}

/** Resolve a parser symbol ID; used by the codegen interner adapter only. */
export function identifierTextForId(id: number): string | undefined {
  return identifierTexts[id];
}

function grow<T extends Uint8Array | Uint16Array | Int32Array | Uint32Array | Float64Array>(column: T, capacity: number): T {
  if (column.length >= capacity) return column;
  const nextCapacity = Math.max(capacity, Math.max(16, capacity * 2));
  const next = new (column.constructor as { new(length: number): T })(nextCapacity);
  next.set(column as never);
  if (next instanceof Int32Array) next.fill(-1, column.length);
  return next;
}

function ensureCapacity(table: AstTable, capacity: number): void {
  table.kinds = grow(table.kinds, capacity);
  table.firstChildren = grow(table.firstChildren, capacity);
  table.nextSiblings = grow(table.nextSiblings, capacity);
  table.starts = grow(table.starts, capacity);
  table.operatorKinds = grow(table.operatorKinds, capacity);
  table.numericValues = grow(table.numericValues, capacity);
  table.numericLiteralSafeIntegers = grow(table.numericLiteralSafeIntegers, capacity);
  table.nameIds = grow(table.nameIds, capacity);
  table.literalStarts = grow(table.literalStarts, capacity);
  table.literalLengths = grow(table.literalLengths, capacity);
  table.literalValid = grow(table.literalValid, capacity);
  table.parameterTypes = grow(table.parameterTypes, capacity);
  table.parameterInitializers = grow(table.parameterInitializers, capacity);
  table.returnTypes = grow(table.returnTypes, capacity);
  table.flags = grow(table.flags, capacity);
  if (table.tails === undefined) throw new Error("cannot modify a finalized AST");
  table.tails = grow(table.tails, capacity);
  table.owners = grow(table.owners, capacity);
  table.ends = grow(table.ends, capacity);
}

export function createAstTable(source: Bytes): AstTable {
  const table: AstTable = {
    source,
    nodeCount: 0,
    kinds: new Uint16Array(16),
    firstChildren: new Int32Array(16).fill(-1),
    nextSiblings: new Int32Array(16).fill(-1),
    starts: new Uint32Array(16),
    operatorKinds: new Uint16Array(16),
    numericValues: new Float64Array(16),
    nameIds: new Int32Array(16).fill(-1),
    literalStarts: new Uint32Array(16),
    literalLengths: new Uint32Array(16),
    literalValid: new Uint8Array(16),
    parameterTypes: new Uint8Array(16),
    parameterInitializers: new Int32Array(16).fill(-1),
    returnTypes: new Uint8Array(16),
    literalBytes: new Bytes(0),
    flags: new Uint8Array(16),
    tails: new Int32Array(16).fill(-1),
    owners: new Int32Array(16).fill(-1),
    ends: new Uint32Array(16),
    building: true,
    numericLiteralSafeIntegers: new Uint8Array(16),
  };
  return table;
}

export function addAstFlags(table: AstTable, node: number, flags: number): void {
  table.flags[node] |= flags;
}

function decodeLiteralSegment(value: string): string | undefined {
  let result = "";
  for (let index = 0; index < value.length; index++) {
    const current = value[index];
    if (current !== "\\" || index + 1 >= value.length) {
      result += current;
      continue;
    }
    const escaped = value[++index];
    if (escaped === "\n") continue;
    if (escaped === "\r") {
      if (value[index + 1] === "\n") index++;
      continue;
    }
    if (escaped === "\u2028" || escaped === "\u2029") continue;

    const simple: Record<string, string> = {
      "\\": "\\", "'": "'", '"': '"', b: "\b", f: "\f",
      n: "\n", r: "\r", t: "\t", v: "\v",
    };
    if (escaped === "0") {
      if (/[0-9]/.test(value[index + 1] ?? "")) return undefined;
      result += "\0";
      continue;
    }
    if (escaped >= "1" && escaped <= "9") return undefined;
    if (simple[escaped] !== undefined) {
      result += simple[escaped];
      continue;
    }
    if (escaped === "x") {
      const digits = value.slice(index + 1, index + 3);
      if (!/^[\da-fA-F]{2}$/.test(digits)) return undefined;
      result += String.fromCharCode(parseInt(digits, 16));
      index += 2;
      continue;
    }
    if (escaped === "u") {
      if (value[index + 1] === "{") {
        const close = value.indexOf("}", index + 2);
        const digits = close < 0 ? "" : value.slice(index + 2, close);
        if (!/^[\da-fA-F]{1,6}$/.test(digits)) return undefined;
        const point = parseInt(digits, 16);
        if (point > 0x10ffff) return undefined;
        result += String.fromCodePoint(point);
        index = close;
        continue;
      }
      const digits = value.slice(index + 1, index + 5);
      if (!/^[\da-fA-F]{4}$/.test(digits)) return undefined;
      result += String.fromCharCode(parseInt(digits, 16));
      index += 4;
      continue;
    }
    // JavaScript identity escapes (including escaped template delimiters).
    result += escaped;
  }
  return result;
}

function literalContentSpan(kind: number, start: number, length: number): [number, number] | undefined {
  if (kind === SyntaxKind.StringLiteral || kind === SyntaxKind.NoSubstitutionTemplateLiteral ||
      kind === SyntaxKind.TemplateTail) return length >= 2 ? [start + 1, length - 2] : undefined;
  if (kind === SyntaxKind.TemplateHead || kind === SyntaxKind.TemplateMiddle)
    return length >= 3 ? [start + 1, length - 3] : undefined;
  return undefined;
}

function storeLiteralSegment(table: AstTable, node: number, kind: number, start: number, length: number): void {
  const span = literalContentSpan(kind, start, length);
  table.literalStarts[node] = table.literalBytes.length;
  table.literalLengths[node] = 0;
  table.literalValid[node] = 1;
  if (span === undefined) return;
  if (start < 0 || span[0] < 0 || span[1] < 0 || span[0] + span[1] > table.source.length) {
    table.literalValid[node] = 0;
    return;
  }
  const decoded = decodeLiteralSegment(readUtf8(table.source, span[0], span[1]));
  if (decoded === undefined) {
    table.literalValid[node] = 0;
    return;
  }
  const encoded = new TextEncoder().encode(decoded);
  table.literalBytes.push(encoded);
  table.literalLengths[node] = encoded.length;
}

/** Return a decoded literal/template segment from its packed AST payload. */
export function astLiteralText(table: AstTable, node: number): string {
  return readUtf8(table.literalBytes, table.literalStarts[node], table.literalLengths[node]);
}

/** Whether a string/template segment has valid JavaScript escape syntax. */
export function astLiteralIsValid(table: AstTable, node: number): boolean {
  return table.literalValid[node] === 1;
}

export function appendNode(table: AstTable, kind: number, parent: number, start: number, length: number): number {
  const id = table.nodeCount++;
  ensureCapacity(table, table.nodeCount);
  table.kinds[id] = kind;
  table.firstChildren[id] = -1;
  table.nextSiblings[id] = -1;
  table.starts[id] = start;
  table.operatorKinds[id] = 0;
  table.parameterTypes[id] = AST_PARAMETER_UNKNOWN;
  if (kind === SyntaxKind.NumericLiteral) {
    const parsed = parseNumericLiteral(table.source, start, start + length);
    table.numericValues[id] = parsed.value;
    table.numericLiteralSafeIntegers[id] = parsed.safeInteger ? 1 : 0;
  } else if (kind === SyntaxKind.BigIntLiteral) {
    table.numericValues[id] = parseBigIntLiteralValue(table.source, start, start + length);
  } else {
    table.numericValues[id] = 0;
  }
  table.nameIds[id] = kind === SyntaxKind.Identifier &&
      Number.isSafeInteger(start) && start >= 0 &&
      Number.isSafeInteger(length) && length >= 0 && start + length <= table.source.length
    ? internIdentifierText(readUtf8(table.source, start, length)) : -1;
  storeLiteralSegment(table, id, kind, start, length);
  table.flags[id] = 0;
  table.ends[id] = start + length;
  if (parent >= 0) attachChild(table, parent, id);
  return id;
}

function classDeclarationEnd(table: AstTable, start: number): number {
  const sourceLength = table.source.length;
  let depth = 0;
  let quote = 0;
  let opened = false;
  for (let at = start; at < sourceLength; at++) {
    if (quote !== 0) {
      if (table.source.getUint8(at) === 0x5c) at++;
      else if (table.source.getUint8(at) === quote) quote = 0;
      continue;
    }
    if (table.source.getUint8(at) === 0x22 || table.source.getUint8(at) === 0x27 ||
        table.source.getUint8(at) === 0x60) {
      quote = table.source.getUint8(at);
      continue;
    }
    if (table.source.getUint8(at) === 0x7b) { depth++; opened = true; }
    else if (table.source.getUint8(at) === 0x7d && opened && --depth === 0) return at + 1;
  }
  return table.source.length;
}

type TypeAliasScanState = {
  angle: number;
  square: number;
  brace: number;
  paren: number;
  quote: number;
};

function scanTypeAliasByte(table: AstTable, at: number, state: TypeAliasScanState): number {
  const byte = table.source.getUint8(at);
  if (state.quote !== 0) {
    if (byte === 0x5c) return 2;
    if (byte === state.quote) state.quote = 0;
    return 0;
  }
  if (byte === 0x22 || byte === 0x27 || byte === 0x60) { state.quote = byte; return 0; }
  if (byte === 0x3b && state.angle === 0 && state.square === 0 &&
      state.brace === 0 && state.paren === 0) return 1;
  if (byte === 0x3c) state.angle++;
  else if (byte === 0x3e && state.angle > 0) state.angle--;
  else if (byte === 0x5b) state.square++;
  else if (byte === 0x5d && state.square > 0) state.square--;
  else if (byte === 0x7b) state.brace++;
  else if (byte === 0x7d && state.brace > 0) state.brace--;
  else if (byte === 0x28) state.paren++;
  else if (byte === 0x29 && state.paren > 0) state.paren--;
  return 0;
}

function typeAliasEnd(table: AstTable, start: number): number {
  const sourceLength = table.source.length;
  const state: TypeAliasScanState = { angle: 0, square: 0, brace: 0, paren: 0, quote: 0 };
  for (let at = start; at < sourceLength; at++) {
    const step = scanTypeAliasByte(table, at, state);
    if (step === 1) return at + 1;
    if (step === 2) at++;
  }
  return table.source.length;
}

function importSpecifierEnd(table: AstTable, start: number): number {
  let at = start;
  const sourceLength = table.source.length;
  while (at < sourceLength) {
    const byte = table.source.getUint8(at);
    if (byte === 0x2c || byte === 0x7d || byte === 0x22 || byte === 0x27) break;
    if (byte === 0x20 && at + 6 <= sourceLength &&
        table.source.getUint8(at + 1) === 0x66 &&
        table.source.getUint8(at + 2) === 0x72 && table.source.getUint8(at + 3) === 0x6f &&
        table.source.getUint8(at + 4) === 0x6d && isSpace(table.source.getUint8(at + 5))) break;
    at++;
  }
  while (at > start) {
    if (!isSpace(table.source.getUint8(at - 1))) break;
    at--;
  }
  return at;
}

function childrenEnd(table: AstTable, node: number, start: number): number {
  let end = start;
  for (let child = table.firstChildren[node]; child !== -1; child = table.nextSiblings[child])
    end = Math.max(end, nodeEnd(table, child));
  return end;
}

function nodeOpenByte(kind: number): number {
  if (kind === SyntaxKind.ParenthesizedExpression || kind === SyntaxKind.CallExpression) return 0x28;
  if (kind === SyntaxKind.ElementAccessExpression || kind === SyntaxKind.ArrayLiteralExpression ||
      kind === SyntaxKind.ArrayBindingPattern) return 0x5b;
  if (kind === SyntaxKind.ObjectLiteralExpression || kind === SyntaxKind.ObjectBindingPattern ||
      kind === SyntaxKind.Block || kind === SyntaxKind.EnumDeclaration ||
      kind === SyntaxKind.InterfaceDeclaration) return 0x7b;
  return 0;
}

function elementAccessOpening(table: AstTable, node: number, open: number): number {
  const base = table.firstChildren[node];
  if (base === -1) return -1;
  const index = table.nextSiblings[base];
  let end = table.source.length;
  if (index !== -1) end = table.starts[index];
  return findFirstByte(table.source, nodeEnd(table, base), end, open);
}

function callExpressionOpening(table: AstTable, node: number, open: number): number {
  const callee = table.firstChildren[node];
  if (callee === -1) return -1;
  return findFirstByte(table.source, nodeEnd(table, callee), table.source.length, open);
}

function nodeOpening(table: AstTable, node: number, kind: number, start: number): number {
  const open = nodeOpenByte(kind);
  if (!open) return -1;
  if (kind === SyntaxKind.ElementAccessExpression) return elementAccessOpening(table, node, open);
  if (kind === SyntaxKind.CallExpression) return callExpressionOpening(table, node, open);
  return findFirstByte(table.source, start, table.source.length, open);
}

function nodeDelimitedEnd(table: AstTable, node: number, kind: number, start: number): number {
  const opening = nodeOpening(table, node, kind, start);
  if (opening === -1) return -1;
  let closing = 0x7d;
  const openingByte = nodeOpenByte(kind);
  if (openingByte === 0x28) closing = 0x29;
  else if (openingByte === 0x5b) closing = 0x5d;
  const matching = matchingDelimiter(table.source, opening, openingByte, closing);
  if (matching === -1) return -1;
  return matching + 1;
}

function switchStatementEnd(table: AstTable, start: number): number {
  const opening = findFirstByte(table.source, start, table.source.length, 0x28);
  if (opening === -1) return -1;
  const closing = matchingDelimiter(table.source, opening, 0x28, 0x29);
  if (closing === -1) return -1;
  const body = findFirstByte(table.source, closing + 1, table.source.length, 0x7b);
  if (body === -1) return -1;
  const end = matchingDelimiter(table.source, body, 0x7b, 0x7d);
  if (end === -1) return -1;
  return end + 1;
}

function extendStatementEnd(table: AstTable, kind: number, end: number): number {
  if (kind === SyntaxKind.VariableStatement || kind === SyntaxKind.ExpressionStatement ||
      kind === SyntaxKind.ThrowStatement || kind === SyntaxKind.ImportDeclaration) {
    let at = end;
    const sourceLength = table.source.length;
    while (at < sourceLength) {
      if (!isSpace(table.source.getUint8(at))) break;
      at++;
    }
    if (table.source.getUint8(at) === 0x3b) return at + 1;
  }
  if (kind === SyntaxKind.PostfixUnaryExpression || kind === SyntaxKind.NonNullExpression) {
    let at = end;
    const sourceLength = table.source.length;
    while (at < sourceLength) {
      if (!isSpace(table.source.getUint8(at))) break;
      at++;
    }
    const byte = table.source.getUint8(at);
    if (byte === 0x21) return at + 1;
    if ((byte === 0x2b || byte === 0x2d) && table.source.getUint8(at + 1) === byte) return at + 2;
  }
  return end;
}

function variableDeclarationEnd(table: AstTable, node: number, end: number): number {
  const name = table.firstChildren[node];
  if (name === -1 || table.nextSiblings[name] !== -1) return end;
  let at = end;
  while (isSpace(table.source.getUint8(at))) at++;
  if (table.source.getUint8(at) !== 0x3a) return end;
  at++;
  let angle = 0, square = 0, brace = 0, paren = 0, quote = 0;
  let last = at;
  const sourceLength = table.source.length;
  for (; at < sourceLength; at++) {
    const byte = table.source.getUint8(at);
    if (quote !== 0) {
      if (byte === 0x5c) at++;
      else if (byte === quote) quote = 0;
      last = at + 1;
      continue;
    }
    if (byte === 0x22 || byte === 0x27 || byte === 0x60) {
      quote = byte;
      last = at + 1;
      continue;
    }
    if (byte === 0x2f && table.source.getUint8(at + 1) === 0x2f) {
      while (at < sourceLength) {
        const commentByte = table.source.getUint8(at);
        if (commentByte === 0x0a || commentByte === 0x0d) break;
        at++;
      }
      continue;
    }
    if (byte === 0x3c) angle++;
    else if (byte === 0x3e && angle > 0) angle--;
    else if (byte === 0x5b) square++;
    else if (byte === 0x5d && square > 0) square--;
    else if (byte === 0x7b) brace++;
    else if (byte === 0x7d) {
      if (brace === 0) break;
      brace--;
    } else if (byte === 0x28) paren++;
    else if (byte === 0x29 && paren > 0) paren--;
    if (angle === 0 && square === 0 && brace === 0 && paren === 0) {
      if (byte === 0x3b || byte === 0x3d) break;
      if (byte === 0x0a || byte === 0x0d) {
        let next = at + 1;
        while (isSpace(table.source.getUint8(next))) next++;
        const nextByte = table.source.getUint8(next);
        let previousByte = 0;
        if (last > 0) previousByte = table.source.getUint8(last - 1);
        const continues = nextByte === 0x7c || nextByte === 0x26 || nextByte === 0x2e ||
          nextByte === 0x5b || previousByte === 0x7c || previousByte === 0x26 ||
          previousByte === 0x3c || previousByte === 0x2c;
        if (!continues) break;
      }
    }
    if (!isSpace(byte)) last = at + 1;
  }
  return last;
}

/** End offset while parsing; finalized nodes compute spans from syntax and children. */
export function nodeEnd(table: AstTable, node: number): number {
  if (table.building) return table.ends[node];

  const kind = table.kinds[node];
  const start = table.starts[node];
  if (kind === SyntaxKind.OmittedExpression) return start;
  if (kind === SyntaxKind.SourceFile) return table.source.length;
  if (kind === SyntaxKind.Identifier || kind === SyntaxKind.NumericLiteral ||
      kind === SyntaxKind.RegularExpressionLiteral ||
      kind === SyntaxKind.StringLiteral || kind === SyntaxKind.NoSubstitutionTemplateLiteral ||
      kind === SyntaxKind.TemplateHead || kind === SyntaxKind.TemplateMiddle || kind === SyntaxKind.TemplateTail ||
      (kind >= SyntaxKind.CaseKeyword && kind <= SyntaxKind.OfKeyword))
    return start + lexicalLength(table.source, start, kind);

  if (kind === SyntaxKind.ClassDeclaration) return classDeclarationEnd(table, start);
  if (kind === SyntaxKind.SwitchStatement) return switchStatementEnd(table, start);
  if (kind === SyntaxKind.TypeAliasDeclaration) return typeAliasEnd(table, start);
  if (kind === SyntaxKind.ImportSpecifier) return importSpecifierEnd(table, start);

  const end = childrenEnd(table, node, start);
  if (kind === SyntaxKind.VariableDeclaration) return variableDeclarationEnd(table, node, end);
  if (table.firstChildren[node] === -1 && !nodeOpenByte(kind))
    return extendStatementEnd(table, kind, start + lexicalLength(table.source, start, kind));
  const delimited = nodeDelimitedEnd(table, node, kind, start);
  if (delimited === -1) return extendStatementEnd(table, kind, end);
  return extendStatementEnd(table, kind, delimited);
}

export function nodeLength(table: AstTable, node: number): number {
  return nodeEnd(table, node) - table.starts[node];
}

/** Numeric literal value parsed once while the AST is built. */
export function numericLiteralValue(table: AstTable, node: number): number {
  return table.numericValues[node];
}

type ParsedNumericLiteral = {
  value: number;
  safeInteger: boolean;
};

/** Decode one ASCII numeric digit without materializing source text. */
function numericDigitValue(byte: number): number {
  switch (byte) {
    case 0x30: return 0;
    case 0x31: return 1;
    case 0x32: return 2;
    case 0x33: return 3;
    case 0x34: return 4;
    case 0x35: return 5;
    case 0x36: return 6;
    case 0x37: return 7;
    case 0x38: return 8;
    case 0x39: return 9;
    case 0x41: return 10;
    case 0x42: return 11;
    case 0x43: return 12;
    case 0x44: return 13;
    case 0x45: return 14;
    case 0x46: return 15;
    case 0x61: return 10;
    case 0x62: return 11;
    case 0x63: return 12;
    case 0x64: return 13;
    case 0x65: return 14;
    case 0x66: return 15;
    default: return -1;
  }
}

function bigintBitLength(value: bigint): number {
  let bits = 0;
  while (value > 0n) {
    value >>= 1n;
    bits++;
  }
  return bits;
}

function roundedBigIntQuotient(numerator: bigint, denominator: bigint): bigint {
  let quotient = numerator / denominator;
  const remainder = numerator % denominator;
  const doubledRemainder = remainder << 1n;
  if (doubledRemainder > denominator ||
      (doubledRemainder === denominator && (quotient & 1n) !== 0n))
    quotient++;
  return quotient;
}

/** Convert an exact positive rational to the nearest IEEE-754 binary64 value. */
function positiveRationalToNumber(numerator: bigint, denominator: bigint): number {
  if (numerator === 0n) return 0;

  let exponent = bigintBitLength(numerator) - bigintBitLength(denominator);
  if (exponent >= 0) {
    if (numerator < (denominator << BigInt(exponent))) exponent--;
  } else if ((numerator << BigInt(-exponent)) < denominator) {
    exponent--;
  }

  if (exponent > 1023) return Infinity;

  if (exponent >= -1022) {
    const shift = 52 - exponent;
    const scaledNumerator = shift >= 0 ? numerator << BigInt(shift) : numerator;
    const scaledDenominator = shift < 0 ? denominator << BigInt(-shift) : denominator;
    let significand = roundedBigIntQuotient(scaledNumerator, scaledDenominator);
    if (significand >= (1n << 53n)) {
      significand >>= 1n;
      exponent++;
    }
    if (exponent > 1023) return Infinity;
    return Number(significand) * 2 ** (exponent - 52);
  }

  const subnormal = roundedBigIntQuotient(numerator << 1074n, denominator);
  if (subnormal === 0n) return 0;
  return Number(subnormal) * 2 ** -1074;
}

function parseBasePrefixedInteger(source: Bytes, start: number, end: number, radix: number): bigint {
  const base = BigInt(radix);
  let value = 0n;
  for (let at = start + 2; at < end; at++) {
    const byte = source.getUint8(at);
    if (byte === 0x5f) continue;
    const digit = numericDigitValue(byte);
    if (digit < 0 || digit >= radix) return -1n;
    value = value * base + BigInt(digit);
  }
  return value;
}

/** Parse a BigInt token directly from its UTF-8 bytes; the trailing n is syntax only. */
function parseBigIntLiteralValue(source: Bytes, start: number, end: number): number {
  if (start < 0 || end <= start || end > source.length) return 0;
  if (source.getUint8(end - 1) === 0x6e) end--;
  if (end <= start) return 0;

  if (source.getUint8(start) === 0x30 && start + 1 < end) {
    const prefix = source.getUint8(start + 1) | 0x20;
    const radix = prefix === 0x78 ? 16 : prefix === 0x62 ? 2 : prefix === 0x6f ? 8 : 10;
    if (radix !== 10) {
      const value = parseBasePrefixedInteger(source, start, end, radix);
      return value < 0n ? NaN : Number(value);
    }
  }

  let value = 0n;
  for (let at = start; at < end; at++) {
    const byte = source.getUint8(at);
    if (byte === 0x5f) continue;
    const digit = numericDigitValue(byte);
    if (digit < 0 || digit > 9) return NaN;
    value = value * 10n + BigInt(digit);
  }
  return Number(value);
}

/**
 * Parse a numeric token once from source bytes. The exact decimal rational is
 * rounded to binary64, while the same digit pass records safe-integer status.
 */
function parseNumericLiteral(source: Bytes, start: number, end: number): ParsedNumericLiteral {
  if (start < 0 || end <= start || end > source.length)
    return { value: 0, safeInteger: false };

  if (source.getUint8(start) === 0x30 && start + 1 < end) {
    const prefix = source.getUint8(start + 1) | 0x20;
    const radix = prefix === 0x78 ? 16 : prefix === 0x62 ? 2 : prefix === 0x6f ? 8 : 10;
    if (radix !== 10) {
      const value = parseBasePrefixedInteger(source, start, end, radix);
      return {
        value: value < 0n ? NaN : Number(value),
        safeInteger: value >= 0n && value <= 9007199254740991n,
      };
    }
  }

  let significand = 0n;
  let fractionalDigits = 0;
  let significantDigits = 0;
  let trailingZeroes = 0;
  let leadingZeroes = true;
  let afterDecimalPoint = false;
  let exponent = 0;
  let exponentSign = 1;
  let at = start;

  for (; at < end; at++) {
    const byte = source.getUint8(at);
    if (byte === 0x5f) continue;
    if (byte === 0x2e) {
      afterDecimalPoint = true;
      continue;
    }
    if (byte === 0x65 || byte === 0x45) {
      at++;
      if (at < end && (source.getUint8(at) === 0x2b || source.getUint8(at) === 0x2d)) {
        if (source.getUint8(at) === 0x2d) exponentSign = -1;
        at++;
      }
      let exponentDigits = 0;
      for (; at < end; at++) {
        const exponentByte = source.getUint8(at);
        if (exponentByte === 0x5f) continue;
        const digit = numericDigitValue(exponentByte);
        if (digit < 0 || digit > 9) return { value: NaN, safeInteger: false };
        exponent = Math.min(1000000, exponent * 10 + digit);
        exponentDigits++;
      }
      if (exponentDigits === 0) return { value: NaN, safeInteger: false };
      break;
    }

    const digit = numericDigitValue(byte);
    if (digit < 0 || digit > 9) return { value: NaN, safeInteger: false };
    significand = significand * 10n + BigInt(digit);
    if (afterDecimalPoint) fractionalDigits++;
    if (leadingZeroes) {
      if (digit !== 0) {
        leadingZeroes = false;
        significantDigits = 1;
      }
    } else {
      significantDigits++;
      if (digit === 0) trailingZeroes++;
      else trailingZeroes = 0;
    }
  }

  if (significand === 0n) return { value: 0, safeInteger: true };

  exponent *= exponentSign;
  let decimalScale = exponent - fractionalDigits;

  // Remove insignificant trailing zeroes before constructing the exact ratio.
  while (trailingZeroes > 0) {
    significand /= 10n;
    decimalScale++;
    trailingZeroes--;
  }

  const decimalOrder = significantDigits + exponent - fractionalDigits - 1;
  if (decimalOrder > 308)
    return { value: Infinity, safeInteger: false };
  if (decimalOrder < -324)
    return { value: 0, safeInteger: false };

  const safeInteger = decimalScale >= 0 && decimalScale <= 15 &&
    significand * (10n ** BigInt(decimalScale)) <= 9007199254740991n;

  const numerator = decimalScale >= 0
    ? significand * (10n ** BigInt(decimalScale))
    : significand;
  const denominator = decimalScale < 0
    ? 10n ** BigInt(-decimalScale)
    : 1n;

  return {
    value: positiveRationalToNumber(numerator, denominator),
    safeInteger,
  };
}

/** Return the parse-time safe-integer classification without rereading source bytes. */
export function numericLiteralIsSafeInteger(table: AstTable, node: number): boolean {
  return table.kinds[node] === SyntaxKind.NumericLiteral && table.numericLiteralSafeIntegers[node] === 1;
}
export function setNodeLength(table: AstTable, node: number, length: number): void {
  if (!table.building) throw new Error("cannot modify a finalized AST");
  table.ends[node] = table.starts[node] + length;
}

/** Store the lexer token kind representing an expression operator. */
export function setNodeOperatorKind(table: AstTable, node: number, kind: number): void {
  if (!table.building) throw new Error("cannot modify a finalized AST");
  table.operatorKinds[node] = kind;
}

// Legacy codegen consumers still ask for the spelling of an operator. Native
// parser tables carry the lexer token kind, so resolve that in O(1) without
// rescanning source. The TypeScript compatibility adapter currently leaves
// operatorKinds empty; only that path falls back to reading the token gap.
function operatorSpelling(kind: number): string | undefined {
  switch (kind) {
    case SyntaxKind.DotToken: return ".";
    case SyntaxKind.QuestionDotToken: return "?.";
    case SyntaxKind.PlusToken: return "+";
    case SyntaxKind.MinusToken: return "-";
    case SyntaxKind.AsteriskToken: return "*";
    case SyntaxKind.AsteriskAsteriskToken: return "**";
    case SyntaxKind.SlashToken: return "/";
    case SyntaxKind.PercentToken: return "%";
    case SyntaxKind.AmpersandToken: return "&";
    case SyntaxKind.BarToken: return "|";
    case SyntaxKind.CaretToken: return "^";
    case SyntaxKind.LessThanLessThanToken: return "<<";
    case SyntaxKind.GreaterThanGreaterThanToken: return ">>";
    case SyntaxKind.GreaterThanGreaterThanGreaterThanToken: return ">>>";
    case SyntaxKind.AmpersandAmpersandToken: return "&&";
    case SyntaxKind.BarBarToken: return "||";
    case SyntaxKind.QuestionQuestionToken: return "??";
    case SyntaxKind.EqualsEqualsToken: return "==";
    case SyntaxKind.EqualsEqualsEqualsToken: return "===";
    case SyntaxKind.ExclamationEqualsToken: return "!=";
    case SyntaxKind.ExclamationEqualsEqualsToken: return "!==";
    case SyntaxKind.LessThanToken: return "<";
    case SyntaxKind.LessThanEqualsToken: return "<=";
    case SyntaxKind.GreaterThanToken: return ">";
    case SyntaxKind.GreaterThanEqualsToken: return ">=";
    case SyntaxKind.InKeyword: return "in";
    case SyntaxKind.InstanceOfKeyword: return "instanceof";
    case SyntaxKind.EqualsToken: return "=";
    case SyntaxKind.PlusEqualsToken: return "+=";
    case SyntaxKind.MinusEqualsToken: return "-=";
    case SyntaxKind.AsteriskEqualsToken: return "*=";
    case SyntaxKind.AsteriskAsteriskEqualsToken: return "**=";
    case SyntaxKind.SlashEqualsToken: return "/=";
    case SyntaxKind.PercentEqualsToken: return "%=";
    case SyntaxKind.LessThanLessThanEqualsToken: return "<<=";
    case SyntaxKind.GreaterThanGreaterThanEqualsToken: return ">>=";
    case SyntaxKind.GreaterThanGreaterThanGreaterThanEqualsToken: return ">>>=";
    case SyntaxKind.AmpersandEqualsToken: return "&=";
    case SyntaxKind.BarEqualsToken: return "|=";
    case SyntaxKind.AmpersandAmpersandEqualsToken: return "&&=";
    case SyntaxKind.BarBarEqualsToken: return "||=";
    case SyntaxKind.QuestionQuestionEqualsToken: return "??=";
    case SyntaxKind.ExclamationToken: return "!";
    case SyntaxKind.TildeToken: return "~";
    case SyntaxKind.PlusPlusToken: return "++";
    case SyntaxKind.MinusMinusToken: return "--";
    case SyntaxKind.QuestionToken: return "?";
    case SyntaxKind.ColonToken: return ":";
    case SyntaxKind.TypeOfKeyword: return "typeof";
    case SyntaxKind.DeleteKeyword: return "delete";
    case SyntaxKind.NewKeyword: return "new";
    case SyntaxKind.AwaitKeyword: return "await";
    default: return undefined;
  }
}

function isSpace(byte: number): boolean {
  return byte === 0x20 || byte === 0x09 || byte === 0x0a || byte === 0x0d;
}

function findFirstByte(source: Bytes, start: number, end: number, byte: number): number {
  for (let at = start; at < end; at++) if (source.getUint8(at) === byte) return at;
  return -1;
}

function matchingDelimiter(source: Bytes, start: number, open: number, close: number): number {
  let depth = 0, quote = 0;
  for (let at = start; at < source.length; at++) {
    const byte = source.getUint8(at);
    if (quote) {
      if (byte === 0x5c) at++;
      else if (byte === quote) quote = 0;
    } else if (byte === 0x22 || byte === 0x27 || byte === 0x60) quote = byte;
    else if (byte === open) depth++;
    else if (byte === close && --depth === 0) return at;
  }
  return -1;
}

function lexicalLength(source: Bytes, start: number, kind: number): number {
  let at = start;
  const first = source.getUint8(at);
  if (kind === SyntaxKind.RegularExpressionLiteral) {
    let inClass = false;
    at++;
    while (at < source.length) {
      const byte = source.getUint8(at++);
      if (byte === 0x5c) at++;
      else if (byte === 0x5b) inClass = true;
      else if (byte === 0x5d) inClass = false;
      else if (byte === 0x2f && !inClass) break;
    }
    while (at < source.length) {
      const byte = source.getUint8(at);
      if (byte === 0x24 || byte === 0x5f || byte >= 0x41 && byte <= 0x5a ||
          byte >= 0x61 && byte <= 0x7a || byte >= 0x30 && byte <= 0x39) at++;
      else break;
    }
    return at - start;
  }
  if (kind === SyntaxKind.TemplateHead || kind === SyntaxKind.TemplateMiddle || kind === SyntaxKind.TemplateTail) {
    if (kind === SyntaxKind.TemplateMiddle || kind === SyntaxKind.TemplateTail) at++;
    while (at < source.length) {
      const byte = source.getUint8(at++);
      if (byte === 0x5c) at++;
      else if (kind === SyntaxKind.TemplateHead && byte === 0x24 && source.getUint8(at) === 0x7b) return at + 1 - start;
      else if (kind === SyntaxKind.TemplateMiddle && byte === 0x24 && source.getUint8(at) === 0x7b) return at + 1 - start;
      else if (kind === SyntaxKind.TemplateTail && byte === 0x60) return at - start;
    }
    return at - start;
  }
  if (first === 0x22 || first === 0x27 || first === 0x60) {
    at++;
    while (at < source.length) {
      const byte = source.getUint8(at++);
      if (byte === 0x5c) at++;
      else if (byte === first) break;
    }
    return at - start;
  }
  if (kind === SyntaxKind.NumericLiteral) {
    while (at < source.length) {
      const byte = source.getUint8(at);
      if (byte >= 0x30 && byte <= 0x39 || byte >= 0x41 && byte <= 0x5a ||
          byte >= 0x61 && byte <= 0x7a || byte === 0x5f || byte === 0x2e) at++;
      else if ((byte === 0x2b || byte === 0x2d) && at > start &&
          (source.getUint8(at - 1) === 0x65 || source.getUint8(at - 1) === 0x45 ||
           source.getUint8(at - 1) === 0x70 || source.getUint8(at - 1) === 0x50)) at++;
      else break;
    }
    return at - start;
  }
  while (at < source.length) {
    const byte = source.getUint8(at);
    if (byte === 0x24 || byte === 0x5f || byte >= 0x80 ||
        byte >= 0x41 && byte <= 0x5a || byte >= 0x61 && byte <= 0x7a ||
        byte >= 0x30 && byte <= 0x39) at++;
    else break;
  }
  return Math.max(1, at - start);
}

export function attachChild(table: AstTable, parent: number, child: number): void {
  if (!table.building) throw new Error("cannot modify a finalized AST");
  if (table.owners[child] === parent) return;
  table.owners[child] = parent;
  if (table.tails === undefined) throw new Error("cannot modify a finalized AST");
  const last = table.tails[parent];
  if (last === -1) table.firstChildren[parent] = child;
  else table.nextSiblings[last] = child;
  table.tails[parent] = child;
}

export function lastChild(table: AstTable, parent: number): number {
  if (table.building) {
    if (table.tails === undefined) throw new Error("building AST is missing construction tails");
    return table.tails[parent];
  }
  let child = table.firstChildren[parent];
  if (child === -1) return -1;
  while (table.nextSiblings[child] !== -1) child = table.nextSiblings[child];
  return child;
}

// Discard the construction-only tail index. Keep owners as the persistent
// parent index used by module linking after AST finalization.
export function finalizeAstTable(table: AstTable): AstTable {
  table.kinds = table.kinds.slice(0, table.nodeCount);
  table.firstChildren = table.firstChildren.slice(0, table.nodeCount);
  table.nextSiblings = table.nextSiblings.slice(0, table.nodeCount);
  table.starts = table.starts.slice(0, table.nodeCount);
  table.operatorKinds = table.operatorKinds.slice(0, table.nodeCount);
  table.numericValues = table.numericValues.slice(0, table.nodeCount);
  table.numericLiteralSafeIntegers = table.numericLiteralSafeIntegers.slice(0, table.nodeCount);
  table.nameIds = table.nameIds.slice(0, table.nodeCount);
  table.literalStarts = table.literalStarts.slice(0, table.nodeCount);
  table.literalLengths = table.literalLengths.slice(0, table.nodeCount);
  table.literalValid = table.literalValid.slice(0, table.nodeCount);
  table.parameterTypes = table.parameterTypes.slice(0, table.nodeCount);
  table.parameterInitializers = table.parameterInitializers.slice(0, table.nodeCount);
  table.returnTypes = table.returnTypes.slice(0, table.nodeCount);
  table.flags = table.flags.slice(0, table.nodeCount);
  table.tails = undefined;
  table.owners = table.owners.slice(0, table.nodeCount);
  table.ends = table.ends.slice(0, table.nodeCount);
  table.building = false;
  return table;
}
