import { SyntaxKind } from "../parser/syntax";
import { readIntern } from "../name";
import type { AstTable } from "../parser/ast";
import { astText } from "./ast-text";
import type { CompilerContext } from "./context";
import { namespaceFunction } from "./context";
import { ARG_REG_COUNT } from "./functions";
import { argRegister, funcIndexInSource, recordCall } from "./functions";
import { call, movFloatImm, movImm, movReg, popReg, pushReg } from "./control-flow";

const CALL_CALL_R_RAX = 0;

function siblingCount(table: AstTable, first: number): number {
  let count = 0;
  for (let sibling = first; sibling !== -1; sibling = table.nextSiblings[sibling]) count++;
  return count;
}

function resolveNamespaceFunction(table: AstTable, receiver: number, property: number, ctx: CompilerContext): number {
  const namespaceId = readIntern(astText(table, receiver), ctx);
  const memberId = readIntern(astText(table, property), ctx);
  return namespaceId === -1 || memberId === -1 ? -1 : namespaceFunction(namespaceId, memberId, ctx) ?? -1;
}

function unwrapExpression(table: AstTable, node: number): number {
  while (node !== -1 && (
    table.kinds[node] === SyntaxKind.ParenthesizedExpression ||
    table.kinds[node] === SyntaxKind.AsExpression ||
    table.kinds[node] === SyntaxKind.NonNullExpression ||
    table.kinds[node] === SyntaxKind.SatisfiesExpression
  )) node = table.firstChildren[node];
  return node;
}

function resolveUserFunction(table: AstTable, index: number, ctx: CompilerContext): number {
  const callee = unwrapExpression(table, table.firstChildren[index]);
  if (callee === -1) return -1;
  if (table.kinds[callee] === SyntaxKind.Identifier) return funcIndexInSource(astText(table, callee), table, ctx);
  if (table.kinds[callee] !== SyntaxKind.PropertyAccessExpression) return -1;
  const receiverNode = table.firstChildren[callee];
  const property = receiverNode === -1 ? -1 : table.nextSiblings[receiverNode];
  const receiver = unwrapExpression(table, receiverNode);
  if (receiver === -1 || property === -1 || table.kinds[receiver] !== SyntaxKind.Identifier) return -1;
  return resolveNamespaceFunction(table, receiver, property, ctx);
}

// Lower calls to functions declared in the current source AST. Arguments are
// evaluated directly into the platform argument registers, then the shared
// rel32 call record is patched after function bodies are emitted.
function containsSourceCall(table: AstTable, index: number): boolean {
  if (index === -1) return false;
  if (table.kinds[index] === SyntaxKind.CallExpression) return true;
  for (let child = table.firstChildren[index]; child !== -1; child = table.nextSiblings[child]) {
    if (containsSourceCall(table, child)) return true;
  }
  return false;
}

function lowerSourceCallArgument(
  dest: number,
  table: AstTable,
  index: number,
  ctx: CompilerContext,
  expr: (dest: number, table: AstTable, index: number) => boolean,
): boolean {
  if (table.kinds[index] === SyntaxKind.NumericLiteral) {
    const value = Number(astText(table, index).replaceAll("_", ""));
    if (Number.isNaN(value)) return false;
    if (Number.isSafeInteger(value)) movImm(dest, value, ctx);
    else movFloatImm(dest, value, ctx);
    return true;
  }
  return expr(dest, table, index);
}

function userCallArguments(
  table: AstTable,
  arg: number,
  ctx: CompilerContext,
  expr: (dest: number, table: AstTable, index: number) => boolean,
  argIndex: number,
): boolean {
  if (arg === -1) return true;
  if (argIndex >= ARG_REG_COUNT) return false;

  // Later arguments may contain calls. Preserve already evaluated ABI values
  // across those calls, which are free to reuse every argument register.
  const preservePrevious = containsSourceCall(table, arg);
  if (preservePrevious) {
    for (let previous = 0; previous < argIndex; previous++) pushReg(argRegister(previous), ctx);
  }
  // Keep a direct nested call's result in rax until the saved argument
  // registers have been restored. Moving it into the current argument register
  // before the pops makes the call/restore sequence harder to reason about and
  // can overwrite the expected ABI preservation boundary.
  const directNestedUserCall =
    table.kinds[arg] === SyntaxKind.CallExpression && resolveUserFunction(table, arg, ctx) !== -1;
  const supported = directNestedUserCall
    ? sourceUserCall(CALL_CALL_R_RAX, table, arg, ctx, expr)
    : lowerSourceCallArgument(argRegister(argIndex), table, arg, ctx, expr);
  if (preservePrevious) {
    for (let previous = argIndex - 1; previous >= 0; previous--) popReg(argRegister(previous), ctx);
  }
  if (!supported) return false;
  if (directNestedUserCall && argRegister(argIndex) !== CALL_CALL_R_RAX) {
    movReg(argRegister(argIndex), CALL_CALL_R_RAX, ctx);
  }

  return userCallArguments(table, table.nextSiblings[arg], ctx, expr, argIndex + 1);
}

export function sourceUserCall(
  dest: number,
  table: AstTable,
  index: number,
  ctx: CompilerContext,
  expr: (dest: number, table: AstTable, index: number) => boolean,
): boolean {
  const fi = resolveUserFunction(table, index, ctx);
  if (fi === -1) return false;
  const argumentCount = siblingCount(table, table.nextSiblings[table.firstChildren[index]]);
  if (argumentCount > ARG_REG_COUNT) {
    ctx.warnings.push(`source function call at byte ${table.starts[index]} has too many arguments`);
    return false;
  }
  const parameterCount = ctx.funcParamCounts[fi] ?? 0;
  if (argumentCount !== parameterCount) {
    ctx.warnings.push(
      `source function call at byte ${table.starts[index]} expects ${parameterCount} arguments but got ${argumentCount}`,
    );
    return false;
  }
  if (!userCallArguments(table, table.nextSiblings[table.firstChildren[index]], ctx, expr, 0)) {
    ctx.warnings.push(`source function argument at byte ${table.starts[index]} cannot be lowered`);
    return false;
  }
  recordCall(call(ctx), fi, ctx);
  if (dest !== CALL_CALL_R_RAX) movReg(dest, CALL_CALL_R_RAX, ctx);
  return true;
}

