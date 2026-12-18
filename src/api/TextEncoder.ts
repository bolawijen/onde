import type * as ts from "typescript";
import { AST_FLAG_OPTIONAL_ACCESS } from "../parser/ast";
import type { AstTable } from "../parser/ast";
import { SyntaxKind } from "../parser/syntax";
import { identifierText } from "../parser/identifier";
import type { CompilerContext } from "../codegen/context";
import { astTextEquals } from "../codegen/ast-text";
import { evalSourceString, evalString, registerBufferById, stringAddr } from "../codegen/tables";
import {
  addImm, cmp, cmpJccFalse, jccFalse, jmp, loadByteIndexed, movImm, movReg,
  patchJump, popReg, pushReg, storeElem, storeElemIndexed,
} from "../codegen/control-flow";
import { CMP_LT, CMP_NE } from "../codegen/ops";
import { mmapRegister } from "../codegen/syscall";

type TableEvaluator = (
  dest: number, table: AstTable, ctx: CompilerContext, index: number,
) => boolean;
type ExpressionEvaluator = (
  dest: number, expression: ts.Expression, ctx: CompilerContext,
) => boolean;

const RAX = 0;
const R8 = 8;
const R9 = 9;
const R10 = 10;
const R11 = 11;
const BYTE_SCRATCH = 1;

function tableEncodeArgument(table: AstTable, callIndex: number): number | undefined {
  if (callIndex < 0 || table.kinds[callIndex] !== SyntaxKind.CallExpression) return undefined;
  const callee = table.firstChildren[callIndex];
  if (callee < 0 || table.kinds[callee] !== SyntaxKind.PropertyAccessExpression ||
      (table.flags[callee] & AST_FLAG_OPTIONAL_ACCESS) !== 0) return undefined;
  const receiver = table.firstChildren[callee];
  const property = receiver < 0 ? -1 : table.nextSiblings[receiver];
  if (receiver < 0 || property < 0 ||
      astTextEquals(table, property, "encode") !== true ||
      table.kinds[receiver] !== SyntaxKind.NewExpression) return undefined;

  const first = table.firstChildren[receiver];
  const constructorCall = first >= 0 && table.kinds[first] === SyntaxKind.CallExpression
    ? first : -1;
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

function expressionEncodeArgument(call: ts.CallExpression): ts.Expression | null | undefined {
  if (call.expression.kind !== SyntaxKind.PropertyAccessExpression) return undefined;
  const access = call.expression as ts.PropertyAccessExpression;
  if (access.questionDotToken || access.name.kind !== SyntaxKind.Identifier ||
      identifierText(access.name) !== "encode" ||
      access.expression.kind !== SyntaxKind.NewExpression) return undefined;

  const constructor = access.expression as ts.NewExpression;
  if (constructor.expression.kind !== SyntaxKind.Identifier ||
      identifierText(constructor.expression as ts.Identifier) !== "TextEncoder") return undefined;
  if ((constructor.arguments?.length ?? 0) !== 0) return null;
  if ((call.arguments?.length ?? 0) !== 1) return null;
  return call.arguments[0];
}

function encodeCString(dest: number, source: number, ctx: CompilerContext): boolean {
  if (source === RAX || source === BYTE_SCRATCH || source === R10 || source === R11)
    return false;

  // Keep the source alive while scanning its UTF-8 bytes and across mmap.
  pushReg(source, ctx);
  movImm(R10, 0, ctx);
  const scan = ctx.instructs.length;
  loadByteIndexed(R11, source, R10, ctx);
  cmp({ reg: R11 }, { imm: 0 }, ctx);
  const scanned = jccFalse(cmpJccFalse(CMP_NE), ctx);
  addImm(R10, 1, ctx);
  patchJump(jmp(ctx), scan, ctx);
  patchJump(scanned, ctx.instructs.length, ctx);

  // Allocate a 16-byte array header plus one byte per UTF-8 byte.
  pushReg(R10, ctx);
  addImm(R10, 16, ctx);
  mmapRegister(R10, RAX, ctx);
  popReg(R10, ctx);
  popReg(source, ctx);

  storeElem(RAX, -8, R10, 8, ctx);
  addImm(RAX, 16, ctx);

  // Copy the payload without the NUL terminator.
  movImm(R11, 0, ctx);
  const copy = ctx.instructs.length;
  cmp({ reg: R11 }, { reg: R10 }, ctx);
  const copied = jccFalse(cmpJccFalse(CMP_LT), ctx);
  loadByteIndexed(BYTE_SCRATCH, source, R11, ctx);
  storeElemIndexed(RAX, R11, BYTE_SCRATCH, 1, ctx);
  addImm(R11, 1, ctx);
  patchJump(jmp(ctx), copy, ctx);
  patchJump(copied, ctx.instructs.length, ctx);

  storeElem(RAX, -16, R10, 8, ctx);
  if (dest !== RAX) movReg(dest, RAX, ctx);
  return true;
}

function evaluateTableInput(
  dest: number, table: AstTable, index: number, ctx: CompilerContext, evaluate: TableEvaluator,
): boolean {
  const constant = evalSourceString(table, index, ctx);
  if (constant !== undefined) {
    stringAddr(dest, constant, ctx);
    return true;
  }
  return evaluate(dest, table, ctx, index);
}

function evaluateExpressionInput(
  dest: number, expression: ts.Expression, ctx: CompilerContext, evaluate: ExpressionEvaluator,
): boolean {
  const constant = evalString(expression, ctx);
  if (constant !== null) {
    stringAddr(dest, constant, ctx);
    return true;
  }
  return evaluate(dest, expression, ctx);
}

export function textEncoderTableCall(
  dest: number, table: AstTable, callIndex: number, ctx: CompilerContext, evaluate: TableEvaluator,
): boolean | undefined {
  const argument = tableEncodeArgument(table, callIndex);
  if (argument === undefined) return undefined;
  if (argument < 0) return false;

  const source = dest === R8 ? R9 : R8;
  if (!evaluateTableInput(source, table, argument, ctx, evaluate)) return false;
  return encodeCString(dest, source, ctx);
}

export function textEncoderExpressionCall(
  dest: number, call: ts.CallExpression, ctx: CompilerContext, evaluate: ExpressionEvaluator,
): boolean | undefined {
  const argument = expressionEncodeArgument(call);
  if (argument === undefined) return undefined;
  if (argument === null) return false;

  const source = dest === R8 ? R9 : R8;
  if (!evaluateExpressionInput(source, argument, ctx, evaluate)) return false;
  return encodeCString(dest, source, ctx);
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
