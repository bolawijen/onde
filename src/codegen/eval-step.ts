import { SyntaxKind } from "../parser/syntax";
import type { AstTable } from "../parser/ast";
import { astText } from "./ast-text";
import { operatorText } from "../parser/ast";
import { readIntern } from "../name";
import type { CompilerContext } from "./context";

export function lowerTableLoopStep(
  table: AstTable,
  index: number,
  ctx: CompilerContext,
  callbacks: {
    assignment: (table: AstTable, ctx: CompilerContext, index: number) => boolean;
    updateName: (nameId: number, increment: boolean, ctx: CompilerContext) => boolean;
  },
): void {
  if (table.kinds[index] === SyntaxKind.PostfixUnaryExpression ||
      table.kinds[index] === SyntaxKind.PrefixUnaryExpression) {
    const operand = table.firstChildren[index];
    const operator = operatorText(table, index);
    if (table.kinds[operand] !== SyntaxKind.Identifier ||
        (operator !== "++" && operator !== "--") ||
        !callbacks.updateName(readIntern(astText(table, operand), ctx), operator === "++", ctx)) {
      ctx.warnings.push(`native loop increment at byte ${table.starts[index]} is not lowered`);
      return;
    }
    return;
  }
  if (table.kinds[index] === SyntaxKind.BinaryExpression) {
    if (!callbacks.assignment(table, ctx, index))
      ctx.warnings.push(`native loop assignment at byte ${table.starts[index]} is not lowered`);
    return;
  }
  ctx.warnings.push(`native loop step at byte ${table.starts[index]} is not lowered`);
}
