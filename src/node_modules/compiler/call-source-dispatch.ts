import type { AstTable } from "../parser/ast";
import { astText, astNameId, astTextEquals } from "./ast-text";
import type { CompilerContext } from "./context";
import { namespaceFunction } from "./context";
import { readIntern } from "../name";
import { sourceCall as lowerSourceCall } from "./source-calls";
import { bytesTableCall } from "./bytes";

type TableExpressionEvaluator = (dest: number, table: AstTable, ctx: CompilerContext, index: number) => boolean;

function resolveNamespaceFunction(table: AstTable, receiver: number, property: number, ctx: CompilerContext): number {
  const namespaceId = astNameId(table, receiver, ctx);
  const memberId = astNameId(table, property, ctx);
  return namespaceId === -1 || memberId === -1 ? -1 : namespaceFunction(namespaceId, memberId, ctx) ?? -1;
}


export function sourceCall(
  dest: number, table: AstTable, index: number, ctx: CompilerContext, statement = false,
  evaluate?: TableExpressionEvaluator,
): boolean {
  const byteCall = bytesTableCall(dest, table, index, ctx, evaluate);
  if (byteCall !== undefined) return byteCall;
  return lowerSourceCall(dest, table, index, ctx, statement, evaluate, resolveNamespaceFunction);
}
