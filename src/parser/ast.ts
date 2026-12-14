import { Bytes } from "../bytes";
import { SyntaxKind } from "./syntax";

// AST node kinds. Node IDs are row indexes shared by every column; relations
// are integer indexes rather than per-node objects.
export const NodeKind = {
  SourceFile: SyntaxKind.SourceFile,
  VariableStatement: SyntaxKind.VariableStatement,
  VariableDeclaration: SyntaxKind.VariableDeclaration,
  FunctionDeclaration: SyntaxKind.FunctionDeclaration,
  ArrayLiteralExpression: SyntaxKind.ArrayLiteralExpression,
  ObjectLiteralExpression: SyntaxKind.ObjectLiteralExpression,
  PropertyAssignment: SyntaxKind.PropertyAssignment,
  ShorthandPropertyAssignment: SyntaxKind.ShorthandPropertyAssignment,
  Identifier: SyntaxKind.Identifier,
  NumericLiteral: SyntaxKind.NumericLiteral,
  StringLiteral: SyntaxKind.StringLiteral,
  NoSubstitutionTemplateLiteral: SyntaxKind.NoSubstitutionTemplateLiteral,
  TemplateExpression: SyntaxKind.TemplateExpression,
  TemplateSpan: SyntaxKind.TemplateSpan,
  TemplateHead: SyntaxKind.TemplateHead,
  TemplateMiddle: SyntaxKind.TemplateMiddle,
  TemplateTail: SyntaxKind.TemplateTail,
  NonNullExpression: SyntaxKind.NonNullExpression,
  FalseKeyword: SyntaxKind.FalseKeyword,
  NullKeyword: SyntaxKind.NullKeyword,
  TrueKeyword: SyntaxKind.TrueKeyword,
  BinaryExpression: SyntaxKind.BinaryExpression,
  IfStatement: SyntaxKind.IfStatement,
  ExpressionStatement: SyntaxKind.ExpressionStatement,
  ImportDeclaration: SyntaxKind.ImportDeclaration,
  ImportBinding: SyntaxKind.ImportSpecifier,
  NamespaceImport: SyntaxKind.NamespaceImport,
  PropertyAccessExpression: SyntaxKind.PropertyAccessExpression,
  ElementAccessExpression: SyntaxKind.ElementAccessExpression,
  CallExpression: SyntaxKind.CallExpression,
  AssignmentExpression: SyntaxKind.BinaryExpression,
  EmptyStatement: SyntaxKind.EmptyStatement,
  ForStatement: SyntaxKind.ForStatement,
  Block: SyntaxKind.Block,
  PostfixUnaryExpression: SyntaxKind.PostfixUnaryExpression,
  TryStatement: SyntaxKind.TryStatement,
  CatchClause: SyntaxKind.CatchClause,
  AwaitExpression: SyntaxKind.AwaitExpression,
  TypeOfExpression: SyntaxKind.TypeOfExpression,
  PrefixUnaryExpression: SyntaxKind.PrefixUnaryExpression,
  ForOfStatement: SyntaxKind.ForOfStatement,
  ConditionalExpression: SyntaxKind.ConditionalExpression,
  NewExpression: SyntaxKind.NewExpression,
  ThrowStatement: SyntaxKind.ThrowStatement,
  ParenthesizedExpression: SyntaxKind.ParenthesizedExpression,
} as const;

export enum AstColumn {
  source = 0,
  kinds = 2,
  firstChildren = 4,
  nextSiblings = 6,
  starts = 7,
}

export const AST_FLAG_EXPORTED = 1;
export const AST_FLAG_CONST = 2;
export const AST_FLAG_LET = 4;
export const AST_FLAG_VAR = 8;

export type AstTable = {
  source: Bytes;
  nodeCount: number;
  kinds: Uint16Array;
  firstChildren: Int32Array;
  nextSiblings: Int32Array;
  starts: Uint32Array;
  flags: Uint8Array;
}

type Builder = { tails: Int32Array; owners: Int32Array; ends: Uint32Array };
const builders = new WeakMap<AstTable, Builder>();

function grow<T extends Uint8Array | Uint16Array | Int32Array | Uint32Array>(column: T, capacity: number): T {
  if (column.length >= capacity) return column;
  const nextCapacity = Math.max(capacity, Math.max(16, column.length * 2));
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
  table.flags = grow(table.flags, capacity);
  const builder = builders.get(table)!;
  builder.tails = grow(builder.tails, capacity);
  builder.owners = grow(builder.owners, capacity);
  builder.ends = grow(builder.ends, capacity);
}

export function createAstTable(source: Bytes): AstTable {
  const table: AstTable = {
    source,
    nodeCount: 0,
    kinds: new Uint16Array(16),
    firstChildren: new Int32Array(16).fill(-1),
    nextSiblings: new Int32Array(16).fill(-1),
    starts: new Uint32Array(16),
    flags: new Uint8Array(16),
  };
  builders.set(table, {
    tails: new Int32Array(16).fill(-1),
    owners: new Int32Array(16).fill(-1),
    ends: new Uint32Array(16),
  });
  return table;
}

export function addAstFlags(table: AstTable, node: number, flags: number): void {
  table.flags[node] |= flags;
}

export function appendNode(table: AstTable, kind: number, parent: number, start: number, length: number): number {
  const id = table.nodeCount++;
  ensureCapacity(table, table.nodeCount);
  table.kinds[id] = kind;
  table.firstChildren[id] = -1;
  table.nextSiblings[id] = -1;
  table.starts[id] = start;
  table.flags[id] = 0;
  builders.get(table)!.ends[id] = start + length;
  if (parent >= 0) attachChild(table, parent, id);
  return id;
}

/** End offset while parsing; finalized nodes compute spans from syntax and children. */
export function nodeEnd(table: AstTable, node: number): number {
  const builder = builders.get(table);
  if (builder) return builder.ends[node];

  const kind = table.kinds[node];
  const start = table.starts[node];
  if (kind === SyntaxKind.OmittedExpression) return start;
  if (kind === SyntaxKind.SourceFile) return table.source.length;
  if (kind === SyntaxKind.Identifier || kind === SyntaxKind.NumericLiteral ||
      kind === SyntaxKind.StringLiteral || kind === SyntaxKind.NoSubstitutionTemplateLiteral ||
      kind === SyntaxKind.TemplateHead || kind === SyntaxKind.TemplateMiddle || kind === SyntaxKind.TemplateTail ||
      (kind >= SyntaxKind.CaseKeyword && kind <= SyntaxKind.OfKeyword))
    return start + lexicalLength(table.source, start, kind);

  if (kind === SyntaxKind.ClassDeclaration) {
    let depth = 0, quote = 0;
    let opened = false;
    for (let at = start; at < table.source.length; at++) {
      const byte = table.source.getUint8(at);
      if (quote !== 0) {
        if (byte === 0x5c) at++;
        else if (byte === quote) quote = 0;
        continue;
      }
      if (byte === 0x22 || byte === 0x27 || byte === 0x60) { quote = byte; continue; }
      if (byte === 0x7b) { depth++; opened = true; }
      else if (byte === 0x7d && opened && --depth === 0) return at + 1;
    }
    return table.source.length;
  }

  if (kind === SyntaxKind.TypeAliasDeclaration) {
    let angle = 0, square = 0, brace = 0, paren = 0;
    let quote = 0;
    for (let at = start; at < table.source.length; at++) {
      const byte = table.source.getUint8(at);
      if (quote !== 0) {
        if (byte === 0x5c) at++;
        else if (byte === quote) quote = 0;
        continue;
      }
      if (byte === 0x22 || byte === 0x27 || byte === 0x60) { quote = byte; continue; }
      if (byte === 0x3b && angle === 0 && square === 0 && brace === 0 && paren === 0) return at + 1;
      if (byte === 0x3c) angle++;
      else if (byte === 0x3e && angle > 0) angle--;
      else if (byte === 0x5b) square++;
      else if (byte === 0x5d && square > 0) square--;
      else if (byte === 0x7b) brace++;
      else if (byte === 0x7d && brace > 0) brace--;
      else if (byte === 0x28) paren++;
      else if (byte === 0x29 && paren > 0) paren--;
    }
    return table.source.length;
  }

  if (kind === SyntaxKind.ImportSpecifier) {
    let at = start;
    while (at < table.source.length) {
      const byte = table.source.getUint8(at);
      if (byte === 0x2c || byte === 0x7d || byte === 0x22 || byte === 0x27) break;
      if (byte === 0x20 && at + 6 <= table.source.length &&
          table.source.getUint8(at + 1) === 0x66 &&
          table.source.getUint8(at + 2) === 0x72 && table.source.getUint8(at + 3) === 0x6f &&
          table.source.getUint8(at + 4) === 0x6d && isSpace(table.source.getUint8(at + 5))) break;
      at++;
    }
    while (at > start && isSpace(table.source.getUint8(at - 1))) at--;
    return at;
  }

  let end = start;
  let hasChildren = false;
  for (let child = table.firstChildren[node]; child !== -1; child = table.nextSiblings[child]) {
    hasChildren = true;
    end = Math.max(end, nodeEnd(table, child));
  }

  const open = kind === SyntaxKind.ParenthesizedExpression || kind === SyntaxKind.CallExpression ? 0x28 :
    kind === SyntaxKind.ElementAccessExpression || kind === SyntaxKind.ArrayLiteralExpression ? 0x5b :
    kind === SyntaxKind.ObjectLiteralExpression || kind === SyntaxKind.Block ? 0x7b : 0;
  const close = open === 0x28 ? 0x29 : open === 0x5b ? 0x5d : open === 0x7b ? 0x7d : 0;
  if (!hasChildren && !open) return start + lexicalLength(table.source, start, kind);
  if (open) {
    let opening: number;
    if (kind === SyntaxKind.ElementAccessExpression) {
      const base = table.firstChildren[node];
      const index = base === -1 ? -1 : table.nextSiblings[base];
      opening = base === -1 || index === -1 ? -1 :
        findFirstByte(table.source, nodeEnd(table, base), table.starts[index], open);
    } else if (kind === SyntaxKind.CallExpression) {
      const callee = table.firstChildren[node];
      opening = callee === -1 ? -1 : findFirstByte(table.source, nodeEnd(table, callee), table.source.length, open);
    } else opening = findFirstByte(table.source, start, table.source.length, open);
    if (opening !== -1) {
      const matching = matchingDelimiter(table.source, opening, open, close);
      if (matching !== -1) end = matching + 1;
    }
  }
  if (kind === SyntaxKind.VariableStatement || kind === SyntaxKind.ExpressionStatement ||
      kind === SyntaxKind.ThrowStatement || kind === SyntaxKind.ImportDeclaration) {
    let at = end;
    while (at < table.source.length && isSpace(table.source.getUint8(at))) at++;
    if (table.source.getUint8(at) === 0x3b) end = at + 1;
  }
  if (kind === SyntaxKind.PostfixUnaryExpression || kind === SyntaxKind.NonNullExpression) {
    let at = end;
    while (at < table.source.length && isSpace(table.source.getUint8(at))) at++;
    const byte = table.source.getUint8(at);
    if (byte === 0x21) end = at + 1;
    else if ((byte === 0x2b || byte === 0x2d) && table.source.getUint8(at + 1) === byte) end = at + 2;
  }
  return end;
}

export function nodeLength(table: AstTable, node: number): number {
  return nodeEnd(table, node) - table.starts[node];
}

export function setNodeLength(table: AstTable, node: number, length: number): void {
  const builder = builders.get(table);
  if (!builder) throw new Error("cannot modify a finalized AST");
  builder.ends[node] = table.starts[node] + length;
}

/** Derive operator text from the gap between the syntax node's operands. */
export function operatorText(table: AstTable, node: number): string {
  const kind = table.kinds[node];
  const first = table.firstChildren[node];
  if (first === -1) return "";
  let from = table.starts[node], to = from;
  if (kind === SyntaxKind.BinaryExpression || kind === SyntaxKind.PropertyAccessExpression) {
    const second = table.nextSiblings[first];
    if (second === -1) return "";
    from = nodeEnd(table, first);
    to = table.starts[second];
  } else if (kind === SyntaxKind.PrefixUnaryExpression || kind === SyntaxKind.AwaitExpression ||
      kind === SyntaxKind.TypeOfExpression || kind === SyntaxKind.NewExpression) {
    from = table.starts[node];
    to = table.starts[first];
  } else if (kind === SyntaxKind.PostfixUnaryExpression || kind === SyntaxKind.NonNullExpression) {
    from = nodeEnd(table, first);
    to = nodeEnd(table, node);
  } else if (kind === SyntaxKind.ConditionalExpression) {
    from = nodeEnd(table, first);
    to = table.starts[table.nextSiblings[first]];
  } else return "";
  return tokenBetween(table.source, from, to);
}

function tokenBetween(source: Bytes, from: number, to: number): string {
  let at = from;
  while (at < to) {
    const byte = source.getUint8(at);
    if (isSpace(byte)) { at++; continue; }
    if (byte === 0x2f && source.getUint8(at + 1) === 0x2f) {
      at += 2;
      while (at < to && source.getUint8(at) !== 0x0a && source.getUint8(at) !== 0x0d) at++;
      continue;
    }
    if (byte === 0x2f && source.getUint8(at + 1) === 0x2a) {
      at += 2;
      while (at + 1 < to && !(source.getUint8(at) === 0x2a && source.getUint8(at + 1) === 0x2f)) at++;
      at = Math.min(to, at + 2);
      continue;
    }
    break;
  }
  if (at >= to) return "";
  const start = at;
  const first = source.getUint8(at);
  if (isWordByte(first)) {
    while (at < to && isWordByte(source.getUint8(at))) at++;
  } else {
    while (at < to && isOperatorByte(source.getUint8(at))) at++;
  }
  let text = "";
  for (let i = start; i < at; i++) text += String.fromCharCode(source.getUint8(i));
  return text;
}

function isWordByte(byte: number): boolean {
  return byte === 0x24 || byte === 0x5f || byte >= 0x80 ||
    byte >= 0x30 && byte <= 0x39 || byte >= 0x41 && byte <= 0x5a || byte >= 0x61 && byte <= 0x7a;
}

function isOperatorByte(byte: number): boolean {
  return byte === 0x21 || byte === 0x25 || byte === 0x26 || byte === 0x2a || byte === 0x2b ||
    byte === 0x2d || byte === 0x2e || byte === 0x2f || byte === 0x3a || byte === 0x3c ||
    byte === 0x3d || byte === 0x3e || byte === 0x3f || byte === 0x5e || byte === 0x7c || byte === 0x7e;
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
  const builder = builders.get(table);
  if (!builder) throw new Error("cannot modify a finalized AST");
  if (builder.owners[child] === parent) return;
  builder.owners[child] = parent;
  const last = builder.tails[parent];
  if (last === -1) table.firstChildren[parent] = child;
  else table.nextSiblings[last] = child;
  builder.tails[parent] = child;
}

export function lastChild(table: AstTable, parent: number): number {
  const builder = builders.get(table);
  if (builder) return builder.tails[parent];
  let child = table.firstChildren[parent];
  if (child === -1) return -1;
  while (table.nextSiblings[child] !== -1) child = table.nextSiblings[child];
  return child;
}

// Discard construction-only tails/ownership and trim every packed column to
// the node count before exposing the AST to code generation.
export function finalizeAstTable(table: AstTable): AstTable {
  table.kinds = table.kinds.slice(0, table.nodeCount);
  table.firstChildren = table.firstChildren.slice(0, table.nodeCount);
  table.nextSiblings = table.nextSiblings.slice(0, table.nodeCount);
  table.starts = table.starts.slice(0, table.nodeCount);
  builders.delete(table);
  return table;
}
