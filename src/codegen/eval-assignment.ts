import type { AstTable } from "../parser/ast";
import { readIntern } from "../name";
import { SyntaxKind } from "../parser/syntax";
import { astText } from "./ast-text";
import type { CompilerContext } from "./context";
import { tableNameDestination, loadTableName, storeTableName } from "./eval-storage";
import { binOpFromOperator } from "./eval-operators";
import { applyBinaryOperation } from "./eval-arithmetic";
import { assignTableElement } from "./eval-buffer-assignment";
import { operatorText } from "../parser/ast";


type TableEvaluator = (dest: number, table: AstTable, ctx: CompilerContext, index: number) => boolean;
type CompoundAssignment = (dest: number, operator: string, table: AstTable, right: number, ctx: CompilerContext) => boolean;
type IntegerAnalysis = (table: AstTable, index: number, ctx: CompilerContext) => boolean | undefined;
type AssignmentCallbacks = {
  evaluate: TableEvaluator;
  applyCompound: CompoundAssignment;
  setInteger: (ctx: CompilerContext, nameId: number, value: boolean | undefined) => void;
  isInteger: IntegerAnalysis;
};

export function applyTableCompound(
  dest: number, operator: string, table: AstTable, right: number, ctx: CompilerContext,
  evaluate: (dest: number, table: AstTable, ctx: CompilerContext, index: number) => boolean,
): boolean {
  const op = binOpFromOperator(operator.slice(0, -1));
  return op !== undefined && applyBinaryOperation(dest, op, table, right, ctx, evaluate);
}

export function assignTableIdentifierValue(
  table: AstTable, left: number, right: number, operator: string, ctx: CompilerContext,
  callbacks: AssignmentCallbacks,
): boolean {
  const dest = tableNameDestination(table, left, ctx);
  if (dest === undefined) return false;
  if (operator === "=") {
    if (!callbacks.evaluate(dest, table, ctx, right)) return false;
  } else {
    loadTableName(table, left, dest, ctx);
    if (!callbacks.applyCompound(dest, operator, table, right, ctx)) return false;
  }
  storeTableName(table, left, dest, ctx);
  const nameId = readIntern(astText(table, left), ctx);
  ctx.floatVars[nameId] = 0;
  ctx.booleanVars[nameId] = table.kinds[right] === SyntaxKind.TrueKeyword ||
    table.kinds[right] === SyntaxKind.FalseKeyword ? 1 : 0;
  callbacks.setInteger(ctx, nameId, operator === "=" ? callbacks.isInteger(table, right, ctx) : undefined);
  return true;
}

export function assignTableAssignment(
  table: AstTable, index: number, ctx: CompilerContext, callbacks: AssignmentCallbacks,
): boolean {
  const left = table.firstChildren[index];
  const right = table.nextSiblings[left];
  if (table.kinds[left] === SyntaxKind.ElementAccessExpression)
    return assignTableElement(table, left, right, ctx, callbacks.evaluate);
  if (table.kinds[left] !== SyntaxKind.Identifier) return false;
  return assignTableIdentifierValue(table, left, right, operatorText(table, index), ctx, callbacks);
}
