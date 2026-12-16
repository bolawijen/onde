import * as ts from "typescript";
import { SyntaxKind } from "../parser/syntax";
import { identifierText } from "../parser/identifier";
import type { CompilerContext } from "./context";
import {
  ARG_ARGV_INDEX, ARG_BYTE_BUFFER, ARG_CSTRING_REGISTER, ARG_FLOAT_REGISTER,
  ARG_LIST, ARG_NUMBER, ARG_REGISTER, ARG_STRING, readU32, writeArg, writeArgList,
} from "./args";
import { readIntern, readNameArg, writeIntern } from "../name";
import { evalString, getBuffer, bufferSize } from "./tables";
import { typeofExpression } from "./call-types";
import { warnUnsupported } from "../diagnostic";
import { bunArgIndex } from "./call-arguments";

type Exprter = (dest: number, expr: ts.Expression, ctx: CompilerContext) => boolean;

function writeExprArgv(list: number, index: number, arg: any, ctx: CompilerContext): void {
  const argvIndex = bunArgIndex(arg);
  if (argvIndex !== undefined) writeArg(list, index, ARG_ARGV_INDEX, argvIndex, ctx);
  else warnUnsupported(arg, "call argument must use a literal Bun.argv index", ctx);
}

function writeExprArrayItems(
  childList: number,
  elements: any,
  ctx: CompilerContext,
  expr: Exprter,
  index: number,
): void {
  if (index >= elements.length) return;
  writeExprArg(childList, index, elements[index], ctx, expr);
  writeExprArrayItems(childList, elements, ctx, expr, index + 1);
}

function writeExprArrayList(elements: any, ctx: CompilerContext, expr: Exprter): number {
  const childList = writeArgList(elements.length, ctx);
  writeExprArrayItems(childList, elements, ctx, expr, 0);
  return childList;
}

function writeAwaitedProcessExitArg(list: number, index: number, arg: any, ctx: CompilerContext): void {
  const access = arg.expression;
  if (access.kind === SyntaxKind.PropertyAccessExpression &&
      access.name.kind === SyntaxKind.Identifier && identifierText(access.name) === "exited" &&
      access.expression.kind === SyntaxKind.Identifier) {
    const reg = readNameArg(identifierText(access.expression), ctx);
    if (reg !== undefined) {
      writeArg(list, index, ARG_REGISTER, reg, ctx);
      return;
    }
  }
  warnUnsupported(arg, "awaited process exit must refer to a spawned process", ctx);
}

function writeCallStaticStringArg(list: number, index: number, arg: any, ctx: CompilerContext): void {
  const str = evalString(arg, ctx);
  if (str === null) {
    warnUnsupported(arg, "call argument string expressions must be statically evaluable", ctx);
    return;
  }
  writeArg(list, index, ARG_STRING, writeIntern(str, ctx), ctx);
}

function writeCallIdentifierArg(list: number, index: number, arg: any, ctx: CompilerContext): void {
  if (identifierText(arg) === "NaN" || identifierText(arg) === "Infinity") {
    writeArg(list, index, ARG_NUMBER,
      identifierText(arg) === "NaN" ? Number.NaN : Number.POSITIVE_INFINITY, ctx);
    return;
  }
  let reg: number | undefined;
  const byteBuffer = getBuffer(identifierText(arg), ctx);
  if (byteBuffer !== -1 && bufferSize(byteBuffer, ctx) === 1) {
    writeArg(list, index, ARG_BYTE_BUFFER, byteBuffer, ctx);
    return;
  }
  if (readIntern(identifierText(arg), ctx) !== -1 &&
      ctx.runtimeStringVars[readIntern(identifierText(arg), ctx)]) {
    reg = readNameArg(identifierText(arg), ctx);
    if (reg !== undefined) writeArg(list, index, ARG_CSTRING_REGISTER, reg, ctx);
    return;
  }
  if (readU32(ctx.stringVals, readIntern(identifierText(arg), ctx)) !== undefined &&
      readU32(ctx.stringVals, readIntern(identifierText(arg), ctx)) !== 0) {
    writeArg(list, index, ARG_STRING,
      (readU32(ctx.stringVals, readIntern(identifierText(arg), ctx)) as number) - 1, ctx);
    return;
  }
  reg = readNameArg(identifierText(arg), ctx);
  if (reg !== undefined) {
    writeArg(list, index,
      ctx.floatVars[readIntern(identifierText(arg), ctx)] ? ARG_FLOAT_REGISTER : ARG_REGISTER, reg, ctx);
    return;
  }
  warnUnsupported(arg, `call argument identifier "${identifierText(arg)}" is not a known value`, ctx);
}

function writeCallPrefixUnaryArg(list: number, index: number, arg: any, ctx: CompilerContext): void {
  if (arg.operator !== SyntaxKind.MinusToken && arg.operator !== SyntaxKind.PlusToken) {
    warnUnsupported(arg, "call argument only supports unary plus or minus on numeric literals", ctx);
    return;
  }
  if (arg.operand.kind !== SyntaxKind.NumericLiteral) {
    warnUnsupported(arg, "call argument only supports unary plus or minus on numeric literals", ctx);
    return;
  }
  const value = Number((arg.operand).text.replaceAll("_", ""));
  if (!Number.isFinite(value)) {
    warnUnsupported(arg, "call argument must be a finite numeric literal", ctx);
    return;
  }
  writeArg(list, index, ARG_NUMBER, arg.operator === SyntaxKind.MinusToken ? -value : value, ctx);
}

function writeCallTypeOfArg(list: number, index: number, arg: any, ctx: CompilerContext): void {
  const type = typeofExpression(arg.expression, ctx);
  console.log("typeof-result-debug", { innerKind: arg.expression.kind, expected: ts.SyntaxKind.TypeOfExpression, type });
  if (type !== undefined) writeArg(list, index, ARG_STRING, writeIntern(type, ctx), ctx);
}

export function writeExprArg(list: number, index: number, arg: any, ctx: CompilerContext, expr: Exprter): void {
  const kind = arg.kind;
  if (typeof arg.getText === "function" && arg.getText().includes("typeof"))
    console.log("typeof-arg-debug", { kind, expected: ts.SyntaxKind.TypeOfExpression, text: arg.getText() });
  if (kind === SyntaxKind.StringLiteral) {
    writeArg(list, index, ARG_STRING, writeIntern((arg).text, ctx), ctx);
    return;
  }
  if (kind === SyntaxKind.NumericLiteral) {
    writeArg(list, index, ARG_NUMBER, Number((arg).text.replaceAll("_", "")), ctx);
    return;
  }
  if (kind === SyntaxKind.NoSubstitutionTemplateLiteral) {
    writeArg(list, index, ARG_STRING, writeIntern((arg).text, ctx), ctx);
    return;
  }
  if (kind === SyntaxKind.ElementAccessExpression) {
    writeExprArgv(list, index, arg, ctx);
    return;
  }
  if (kind === SyntaxKind.ArrayLiteralExpression) {
    writeArg(list, index, ARG_LIST, writeExprArrayList((arg).elements, ctx, expr), ctx);
    return;
  }
  if (kind === SyntaxKind.AwaitExpression) {
    writeAwaitedProcessExitArg(list, index, arg, ctx);
    return;
  }
  if (kind === SyntaxKind.BinaryExpression || kind === SyntaxKind.TemplateExpression) {
    writeCallStaticStringArg(list, index, arg, ctx);
    return;
  }
  if (kind === SyntaxKind.Identifier) {
    writeCallIdentifierArg(list, index, arg, ctx);
    return;
  }
  if (kind === SyntaxKind.PrefixUnaryExpression) {
    writeCallPrefixUnaryArg(list, index, arg, ctx);
    return;
  }
  if (kind === ts.SyntaxKind.TypeOfExpression) {
    writeCallTypeOfArg(list, index, arg, ctx);
    return;
  }
  warnUnsupported(arg, "call argument form is not supported", ctx);
}

