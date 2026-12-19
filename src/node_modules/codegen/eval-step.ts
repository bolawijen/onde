import type * as ts from "typescript";
import { SyntaxKind } from "../parser/syntax";
import { identifierText } from "../parser/identifier";
import type { AstTable } from "../parser/ast";
import { astText, astNameId } from "./ast-text";
import { readIntern } from "../name";
import { warnUnsupported } from "../diagnostic";
import type { CompilerContext } from "./context";

type LoopStepCallbacks = {
  assignment: (expression: ts.BinaryExpression | AstTable, ctx: CompilerContext, index?: number) => boolean;
  updateName: (nameId: number, increment: boolean, ctx: CompilerContext) => boolean;
  updateProperty: (expression: ts.Expression, increment: boolean, ctx: CompilerContext) => boolean;
};

export function loopStep(
  expression: ts.Expression | AstTable,
  ctx: CompilerContext,
  index: number,
  callbacks: LoopStepCallbacks,
): void {
  if (index < 0) {
    const node = expression as ts.Expression;
    switch (node.kind) {
      case SyntaxKind.PostfixUnaryExpression:
      case SyntaxKind.PrefixUnaryExpression: {
        const unary = node as ts.PrefixUnaryExpression | ts.PostfixUnaryExpression;
        if (unary.operator !== SyntaxKind.PlusPlusToken && unary.operator !== SyntaxKind.MinusMinusToken) {
          warnUnsupported(node, "this increment/decrement form is not supported", ctx);
          return;
        }
        const increment = unary.operator === SyntaxKind.PlusPlusToken;
        const updated = unary.operand.kind === SyntaxKind.Identifier
          ? callbacks.updateName(readIntern(identifierText(unary.operand as ts.Identifier), ctx), increment, ctx)
          : callbacks.updateProperty(unary.operand, increment, ctx);
        if (!updated) warnUnsupported(node, "increment/decrement target is not a registered variable", ctx);
        return;
      }
      case SyntaxKind.BinaryExpression:
        if (!callbacks.assignment(node as ts.BinaryExpression, ctx))
          warnUnsupported(node, "loop increment assignment is not supported", ctx);
        return;
      default:
        warnUnsupported(node, "loop increment form is not supported", ctx);
        return;
    }
  }
  tableLoopStep(expression as AstTable, index, ctx, callbacks);
}

export function tableLoopStep(
  table: AstTable,
  index: number,
  ctx: CompilerContext,
  callbacks: LoopStepCallbacks,
): void {
  if (table.kinds[index] === SyntaxKind.PostfixUnaryExpression ||
      table.kinds[index] === SyntaxKind.PrefixUnaryExpression) {
    const operand = table.firstChildren[index];
    const operator = table.operatorKinds[index];
    const nameId = operand < 0 ? -1 : astNameId(table, operand, ctx);
    if (table.kinds[operand] !== SyntaxKind.Identifier ||
        (operator !== SyntaxKind.PlusPlusToken && operator !== SyntaxKind.MinusMinusToken) ||
        nameId < 0 || ctx.undefinedVars[nameId] === 1 ||
        !callbacks.updateName(nameId, operator === SyntaxKind.PlusPlusToken, ctx)) {
      ctx.warnings.add(`source loop increment at byte ${table.starts[index]} is not lowered`);
      return;
    }
    return;
  }
  if (table.kinds[index] === SyntaxKind.BinaryExpression) {
    if (!callbacks.assignment(table, ctx, index))
      ctx.warnings.add(`source loop assignment at byte ${table.starts[index]} is not lowered`);
    return;
  }
  ctx.warnings.add(`source loop step at byte ${table.starts[index]} is not lowered`);
}
