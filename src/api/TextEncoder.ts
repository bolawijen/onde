import { AST_FLAG_OPTIONAL_ACCESS } from "../parser/ast";
import type { AstTable } from "../parser/ast";
import { SyntaxKind } from "../parser/syntax";
import type { CompilerContext } from "../codegen/context";
import { astTextEquals } from "../codegen/ast-text";
import { registerBufferById } from "../codegen/tables";

function tableEncodeArgument(table: AstTable, callIndex: number): number | undefined {
  if (callIndex < 0 || table.kinds[callIndex] !== SyntaxKind.CallExpression) return undefined;
  const callee = table.firstChildren[callIndex];
  if (callee < 0 || table.kinds[callee] !== SyntaxKind.PropertyAccessExpression ||
      (table.flags[callee] & AST_FLAG_OPTIONAL_ACCESS) !== 0) return undefined;
  const receiver = table.firstChildren[callee];
  const property = receiver < 0 ? -1 : table.nextSiblings[receiver];
  if (receiver < 0 || property < 0 || astTextEquals(table, property, "encode") !== true ||
      table.kinds[receiver] !== SyntaxKind.NewExpression) return undefined;
  const first = table.firstChildren[receiver];
  const constructorCall = first >= 0 && table.kinds[first] === SyntaxKind.CallExpression ? first : -1;
  const constructor = constructorCall >= 0 ? table.firstChildren[constructorCall] : first;
  if (constructor < 0 || table.kinds[constructor] !== SyntaxKind.Identifier ||
      astTextEquals(table, constructor, "TextEncoder") !== true) return undefined;
  let constructorArgument = table.nextSiblings[constructor];
  while (constructorArgument >= 0 &&
      (table.kinds[constructorArgument] === SyntaxKind.TypeReference ||
       table.kinds[constructorArgument] === SyntaxKind.TypeArgument))
    constructorArgument = table.nextSiblings[constructorArgument];
  if (constructorArgument >= 0) return -1;
  const argument = table.nextSiblings[callee];
  if (argument < 0 || table.nextSiblings[argument] >= 0) return -1;
  return argument;
}

export function registerTextEncoderResult(nameId: number, ctx: CompilerContext): void {
  if (nameId < 0) return;
  registerBufferById(nameId, 1, false, 0, ctx);
  ctx.arrayVars[nameId] = 1;
}

export function isTextEncoderEncodeCall(table: AstTable, callIndex: number): boolean {
  const argument = tableEncodeArgument(table, callIndex);
  return argument !== undefined && argument >= 0;
}
