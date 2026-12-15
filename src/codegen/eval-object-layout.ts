import { SyntaxKind } from "../parser/syntax";
import type { AstTable } from "../parser/ast";
import { readIntern } from "../name";
import type { CompilerContext } from "./context";
import { namespaceFunction } from "./context";
import { funcIndex } from "./functions";
import { astText } from "./ast-text";

function objectReturnParamLayout(table: AstTable, callee: number, paramIndex: number, ctx: CompilerContext): number {
  if (paramIndex < 0) return -1;
  let argument = table.nextSiblings[callee];
  for (let i = 0; i < paramIndex && argument !== -1; i++) argument = table.nextSiblings[argument];
  if (argument === -1 || table.kinds[argument] !== SyntaxKind.Identifier) return -1;
  const id = readIntern(astText(table, argument), ctx);
  return id < 0 ? -1 : (ctx.objectLayouts[id] ?? -1);
}

function objectReturnMember(table: AstTable, callee: number, ctx: CompilerContext): number {
  const receiver = table.firstChildren[callee];
  const namespaceId = readIntern(astText(table, receiver), ctx);
  const memberId = readIntern(astText(table, table.nextSiblings[receiver]), ctx);
  if (namespaceId < 0 || memberId < 0) return -1;
  return namespaceFunction(namespaceId, memberId, ctx) ??
    funcIndex(astText(table, table.nextSiblings[receiver]), ctx);
}

export function objectReturnLayout(table: AstTable, call: number, ctx: CompilerContext): number {
  const callee = table.firstChildren[call];
  if (callee === -1) return -1;
  let fi = -1;
  if (table.kinds[callee] === SyntaxKind.Identifier) {
    fi = funcIndex(astText(table, callee), ctx);
  } else if (table.kinds[callee] === SyntaxKind.PropertyAccessExpression) {
    const receiver = table.firstChildren[callee];
    if (receiver !== -1 && table.nextSiblings[receiver] !== -1 &&
        table.kinds[receiver] === SyntaxKind.Identifier)
      fi = objectReturnMember(table, callee, ctx);
  }
  if (fi < 0) return -1;
  if ((ctx.funcReturnLayouts[fi] ?? -1) >= 0) return ctx.funcReturnLayouts[fi] ?? -1;
  return objectReturnParamLayout(table, callee, ctx.funcReturnParamIndices[fi] ?? -1, ctx);
}
