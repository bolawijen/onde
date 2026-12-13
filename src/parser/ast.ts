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
  lengths = 8,
  operatorStarts = 9,
  operatorLengths = 10,
}

export type AstTable = {
  source: Bytes;
  nodeCount: number;
  kinds: Uint16Array;
  firstChildren: Int32Array;
  nextSiblings: Int32Array;
  starts: Uint32Array;
  lengths: Uint32Array;
  operatorStarts: Int32Array;
  operatorLengths: Uint32Array;
}

type Builder = { tails: Int32Array; owners: Int32Array };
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
  table.lengths = grow(table.lengths, capacity);
  table.operatorStarts = grow(table.operatorStarts, capacity);
  table.operatorLengths = grow(table.operatorLengths, capacity);

  const builder = builders.get(table)!;
  builder.tails = grow(builder.tails, capacity);
  builder.owners = grow(builder.owners, capacity);
}

export function createAstTable(source: Bytes): AstTable {
  const table: AstTable = {
    source,
    nodeCount: 0,
    kinds: new Uint16Array(16),
    firstChildren: new Int32Array(16).fill(-1),
    nextSiblings: new Int32Array(16).fill(-1),
    starts: new Uint32Array(16),
    lengths: new Uint32Array(16),
    operatorStarts: new Int32Array(16).fill(-1),
    operatorLengths: new Uint32Array(16),
  };
  builders.set(table, {
    tails: new Int32Array(16).fill(-1),
    owners: new Int32Array(16).fill(-1),
  });
  return table;
}

export function appendNode(table: AstTable, kind: number, parent: number, start: number, length: number): number {
  const id = table.nodeCount++;
  ensureCapacity(table, table.nodeCount);
  table.kinds[id] = kind;
  table.firstChildren[id] = -1;
  table.nextSiblings[id] = -1;
  table.starts[id] = start;
  table.lengths[id] = length;
  table.operatorStarts[id] = -1;
  table.operatorLengths[id] = 0;

  if (parent >= 0) attachChild(table, parent, id);
  return id;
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
  table.lengths = table.lengths.slice(0, table.nodeCount);
  table.operatorStarts = table.operatorStarts.slice(0, table.nodeCount);
  table.operatorLengths = table.operatorLengths.slice(0, table.nodeCount);
  builders.delete(table);
  return table;
}
