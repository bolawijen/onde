import type * as ts from "typescript";
import { SyntaxKind } from "../parser/syntax";
import { identifierText } from "../parser/identifier";
import { readIntern } from "../name";
import { operatorText } from "../parser/ast";
import type { AstTable } from "../parser/ast";
import type { CompilerContext } from "./context";
import { astText } from "./ast-text";
import { cmp, cmpJccFalse, jccFalse, jmp, movImm, movFloatImm, neg, floatNeg, bitwiseNot32, patchJump } from "./control-flow";
import { CMP_NE } from "./ops";

export interface UnaryExpressionCallbacks {
  evaluate: (dest: number, expression: ts.Expression | AstTable, ctx: CompilerContext, index?: number) => boolean;
  isFloat: (expression: ts.Expression, ctx: CompilerContext) => boolean;
  updateName: (nameId: number, increment: boolean, ctx: CompilerContext) => boolean;
  updateProperty: (expression: ts.Expression, increment: boolean, ctx: CompilerContext) => boolean;
  updateTableProperty: (table: AstTable, index: number, increment: boolean, ctx: CompilerContext, evaluate: UnaryExpressionCallbacks["evaluate"]) => boolean;
}

export function unaryExpression(
  dest: number,
  expression: ts.Expression | AstTable,
  ctx: CompilerContext,
  index: number,
  callbacks: UnaryExpressionCallbacks,
): boolean {
  const table = index >= 0 ? expression as AstTable : undefined;
  const kind = table ? table.kinds[index] : (expression as ts.Expression).kind;
  if (kind === SyntaxKind.PrefixUnaryExpression) {
    if (table) {
      const operand = table.firstChildren[index];
      const operator = operatorText(table, index);
      if (operator === "++" || operator === "--") {
        const increment = operator === "++";
        if (table.kinds[operand] === SyntaxKind.Identifier)
          return callbacks.updateName(readIntern(astText(table, operand), ctx), increment, ctx);
        if (table.kinds[operand] === SyntaxKind.PropertyAccessExpression)
          return callbacks.updateTableProperty(table, operand, increment, ctx, callbacks.evaluate);
        return false;
      }
      if (operator === "~") {
        if (!callbacks.evaluate(dest, table, ctx, operand)) return false;
        bitwiseNot32(dest, ctx);
        return true;
      }
      if (operator === "!") {
        if (!callbacks.evaluate(dest, table, ctx, operand)) return false;
        cmp({ reg: dest }, { imm: 0 }, ctx);
        const falsy = jccFalse(cmpJccFalse(CMP_NE), ctx);
        movImm(dest, 0, ctx);
        const done = jmp(ctx);
        patchJump(falsy, ctx.instructs.length, ctx);
        movImm(dest, 1, ctx);
        patchJump(done, ctx.instructs.length, ctx);
        return true;
      }
      if (operator !== "-") return false;
      if (table.kinds[operand] === SyntaxKind.NumericLiteral) {
        const value = -Number(astText(table, operand).replace(/_/g, ""));
        if (Number.isSafeInteger(value)) {
          movImm(dest, value, ctx);
          return true;
        }
        movFloatImm(dest, value, ctx);
        return true;
      }
      if (callbacks.evaluate(dest, table, ctx, operand)) {
        neg(dest, ctx);
        return true;
      }
      return false;
    }
    const unary = expression as ts.PrefixUnaryExpression;
    if (unary.operator === SyntaxKind.PlusPlusToken || unary.operator === SyntaxKind.MinusMinusToken) {
      const increment = unary.operator === SyntaxKind.PlusPlusToken;
      return unary.operand.kind === SyntaxKind.Identifier
        ? callbacks.updateName(readIntern(identifierText(unary.operand as ts.Identifier), ctx), increment, ctx)
        : callbacks.updateProperty(unary.operand, increment, ctx);
    }
    if (unary.operator === SyntaxKind.MinusToken) {
      const literal = unary.operand.kind === SyntaxKind.NumericLiteral
        ? Number((unary.operand as ts.NumericLiteral).text.replace(/_/g, "")) : undefined;
      if (literal !== undefined && (!Number.isSafeInteger(literal) || Object.is(literal, 0))) {
        movFloatImm(dest, literal, ctx);
        floatNeg(dest, ctx);
        return true;
      }
      if (callbacks.isFloat(unary.operand, ctx) && callbacks.evaluate(dest, unary.operand, ctx)) {
        floatNeg(dest, ctx);
        return true;
      }
      if (callbacks.evaluate(dest, unary.operand, ctx)) {
        neg(dest, ctx);
        return true;
      }
    }
    return false;
  }
  if (kind === SyntaxKind.PostfixUnaryExpression) {
    if (!table) {
      const unary = expression as ts.PostfixUnaryExpression;
      if (unary.operator !== SyntaxKind.PlusPlusToken && unary.operator !== SyntaxKind.MinusMinusToken)
        return false;
      const increment = unary.operator === SyntaxKind.PlusPlusToken;
      return unary.operand.kind === SyntaxKind.Identifier
        ? callbacks.updateName(readIntern(identifierText(unary.operand as ts.Identifier), ctx), increment, ctx)
        : callbacks.updateProperty(unary.operand, increment, ctx);
    }
    const operand = table.firstChildren[index];
    const operator = operatorText(table, index);
    if (operator !== "++" && operator !== "--") return false;
    const increment = operator === "++";
    if (table.kinds[operand] === SyntaxKind.Identifier)
      return callbacks.updateName(readIntern(astText(table, operand), ctx), increment, ctx);
    if (table.kinds[operand] === SyntaxKind.PropertyAccessExpression)
      return callbacks.updateTableProperty(table, operand, increment, ctx, callbacks.evaluate);
  }
  return false;
}
