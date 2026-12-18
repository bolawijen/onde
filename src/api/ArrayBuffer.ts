import type * as ts from "typescript";
import type { AstTable } from "../parser/ast";
import { SyntaxKind } from "../parser/syntax";
import { identifierText } from "../parser/identifier";
import { astNameId, astTextEquals } from "../codegen/ast-text";
import type { CompilerContext } from "../codegen/context";
import { readNameLocation, writeNameLocation } from "../name";
import { loadNameLocation, storeNameLocation } from "../codegen/local-storage";
import { registerBufferById } from "../codegen/tables";
import { mmapPreservingRegisters } from "../codegen/syscall";
import { constantNumber } from "../codegen/eval-constants";

/** arrayVars tag identifying an ArrayBuffer backing allocation. */
export const ARRAY_BUFFER_KIND = 3;

function newExpressionParts(
  table: AstTable, index: number,
): { callee: number; argument: number } | undefined {
  if (index < 0 || table.kinds[index] !== SyntaxKind.NewExpression) return undefined;
  const first = table.firstChildren[index];
  const call = first !== -1 && table.kinds[first] === SyntaxKind.CallExpression ? first : -1;
  const callee = call === -1 ? first : table.firstChildren[call];
  if (callee === -1 || table.kinds[callee] !== SyntaxKind.Identifier) return undefined;
  let argument = table.nextSiblings[callee];
  while (argument !== -1 &&
      (table.kinds[argument] === SyntaxKind.TypeReference ||
       table.kinds[argument] === SyntaxKind.TypeArgument))
    argument = table.nextSiblings[argument];
  return { callee, argument };
}

// Self-host currently needs a fixed, compile-time byteLength.
export function arrayBufferCapacity(
  table: AstTable, index: number, ctx: CompilerContext,
): number | undefined {
  const parts = newExpressionParts(table, index);
  if (!parts || !astTextEquals(table, parts.callee, "ArrayBuffer")) return undefined;
  if (parts.argument === -1) return 0;
  if (table.nextSiblings[parts.argument] !== -1) return undefined;
  const capacity = constantNumber(table, parts.argument, ctx);
  return capacity !== undefined && Number.isSafeInteger(capacity) &&
      capacity >= 0 && capacity <= 0x7ffff000 ? capacity : undefined;
}

function typeScriptCapacity(expression: ts.NewExpression): number | undefined {
  if (expression.expression.kind !== SyntaxKind.Identifier ||
      identifierText(expression.expression as ts.Identifier) !== "ArrayBuffer") return undefined;
  const args = expression.arguments ?? [];
  if (args.length === 0) return 0;
  if (args.length !== 1) return undefined;
  let sign = 1;
  let argument = args[0];
  if (argument.kind === SyntaxKind.PrefixUnaryExpression) {
    const unary = argument as ts.PrefixUnaryExpression;
    if (unary.operator === SyntaxKind.MinusToken) sign = -1;
    else if (unary.operator !== SyntaxKind.PlusToken) return undefined;
    argument = unary.operand;
  }
  if (argument.kind !== SyntaxKind.NumericLiteral) return undefined;
  const capacity = sign * Number((argument as ts.NumericLiteral).text);
  return Number.isSafeInteger(capacity) && capacity >= 0 && capacity <= 0x7ffff000
    ? capacity : undefined;
}

export function arrayBufferConstruction(
  dest: number, expression: ts.Expression | AstTable, ctx: CompilerContext, index = -1,
): boolean {
  const capacity = index < 0
    ? typeScriptCapacity(expression as ts.NewExpression)
    : arrayBufferCapacity(expression as AstTable, index, ctx);
  if (capacity === undefined) return false;
  mmapPreservingRegisters(Math.max(1, capacity), dest, ctx);
  return true;
}

// Store the allocation as a binding and retain its exact byteLength metadata.
export function allocArrayBufferById(
  nameId: number, capacity: number, ctx: CompilerContext,
): boolean {
  if (nameId < 0 || !Number.isSafeInteger(capacity) ||
      capacity < 0 || capacity > 0x7ffff000) return false;
  const location = writeNameLocation(nameId, ctx);
  const destination = location?.kind === "global"
    ? location.register ?? 8
    : location ? 10 : undefined;
  if (!location || destination === undefined) return false;
  mmapPreservingRegisters(Math.max(1, capacity), destination, ctx);
  storeNameLocation(location, destination, ctx.functionFrame ?? undefined, ctx);
  registerBufferById(nameId, 1, false, capacity, ctx);
  ctx.arrayVars[nameId] = ARRAY_BUFFER_KIND;
  return true;
}

export function arrayBufferLocation(nameId: number, ctx: CompilerContext) {
  if (nameId < 0 || ctx.arrayVars[nameId] !== ARRAY_BUFFER_KIND) return undefined;
  return readNameLocation(nameId, ctx);
}

export function loadArrayBuffer(
  dest: number, nameId: number, ctx: CompilerContext,
): boolean {
  const location = arrayBufferLocation(nameId, ctx);
  if (!location) return false;
  loadNameLocation(dest, location, ctx.functionFrame ?? undefined, ctx);
  return true;
}
