// import { Bytes } from "../bytes";
import { Bytes } from "../bytes";
import { SyntaxKind } from "./syntax";

// AST node kinds. Node IDs are row indexes shared by every
// column; relationships are integer indexes rather than per-node objects.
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
  statements = 1,
  kinds = 2,
  parents = 3,
  firstChildren = 4,
  lastChildren = 5,
  nextSiblings = 6,
  starts = 7,
  lengths = 8,
  operatorStarts = 9,
  operatorLengths = 10,
}

export type AstTable = {
  source: Bytes;
  statements: number[];
  kinds: number[];
  parents: number[];
  firstChildren: number[];
  lastChildren: number[];
  nextSiblings: number[];
  starts: number[];
  lengths: number[];
  operatorStarts: number[];
  operatorLengths: number[];
}

export function createAstTable(source: Bytes): AstTable {
  return {
    source, statements: [],
    kinds: [], parents: [], firstChildren: [], lastChildren: [], nextSiblings: [],
    starts: [], lengths: [], operatorStarts: [], operatorLengths: [],
  };
}

export function appendNode(table: AstTable, kind: number, parent: number, start: number, length: number): number {
  const id = table.kinds.length;
  table.kinds.push(kind);
  table.parents.push(-1);
  table.firstChildren.push(-1);
  table.lastChildren.push(-1);
  table.nextSiblings.push(-1);
  table.starts.push(start);
  table.lengths.push(length);
  table.operatorStarts.push(-1);
  table.operatorLengths.push(0);

  if (parent >= 0) attachChild(table, parent, id);
  return id;
}

export function attachChild(table: AstTable, parent: number, child: number): void {
  if (table.parents[child] === parent) return;
  table.parents[child] = parent;
  const last = table.lastChildren[parent];
  if (last === -1) table.firstChildren[parent] = child;
  else table.nextSiblings[last] = child;
  table.lastChildren[parent] = child;
  if (table.kinds[parent] === NodeKind.SourceFile) table.statements.push(child);
}
