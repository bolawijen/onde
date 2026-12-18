import type * as ts from "typescript";
import { SyntaxKind } from "../parser/syntax";
import { identifierText } from "../parser/identifier";
import type { CompilerContext } from "./context";
import { readIntern, readNameLocation, readNumericConstant } from "../name";
import { addImm, movImm, movFloatImm, loadNameLocation, pushReg, popReg, call, store, subImm } from "./control-flow";
import { ARG_REG_COUNT, MAX_FUNCTION_PARAM_COUNT, argRegister, recordCall, stackArgumentAreaSize } from "./functions";
import { warnUnsupported } from "../diagnostic";
import { bunArg, bunArgIndex } from "./call-arguments";
import { containsCall } from "./call-analysis";
import { checkCallException } from "./call-exceptions";
import { typeScriptCallArguments } from "./call-spread";

type Exprter = (dest: number, expr: ts.Expression, ctx: CompilerContext) => boolean;
const CALL_CALL_R_RAX = 0;

function identifierArg(reg: number, expression: ts.Expression, ctx: CompilerContext): boolean {
  const constant = readNumericConstant(readIntern(identifierText(expression), ctx), ctx);
  if (constant !== undefined) {
    if (Number.isSafeInteger(constant)) movImm(reg, constant, ctx);
    else movFloatImm(reg, constant, ctx);
    return true;
  }
  const location = readNameLocation(readIntern(identifierText(expression), ctx), ctx);
  if (!location) return false;
  loadNameLocation(reg, location, ctx.functionFrame ?? undefined, ctx);
  return true;
}

function bunArgFromExpression(reg: number, expression: ts.Expression, ctx: CompilerContext): boolean {
  const index = bunArgIndex(expression);
  if (index === undefined) return false;
  bunArg(reg, index, ctx);
  return true;
}

function callArgument(reg: number, expression: ts.Expression, ctx: CompilerContext, expr: Exprter): boolean {
  const kind = expression.kind;
  if (kind === SyntaxKind.NumericLiteral) {
    const value = Number((expression as ts.NumericLiteral).text.replaceAll("_", ""));
    if (Number.isSafeInteger(value)) movImm(reg, value, ctx);
    else movFloatImm(reg, value, ctx);
    return true;
  }
  if (kind === SyntaxKind.Identifier)
    return identifierArg(reg, expression, ctx);
  if (kind === SyntaxKind.ElementAccessExpression)
    return bunArgFromExpression(reg, expression, ctx);
  if (kind === SyntaxKind.ParenthesizedExpression)
    return callArgument(reg, (expression).expression, ctx, expr);
  if (kind === SyntaxKind.PrefixUnaryExpression) {
    const unary = expression as ts.PrefixUnaryExpression;
    if ((unary.operator !== SyntaxKind.PlusToken && unary.operator !== SyntaxKind.MinusToken) ||
        unary.operand.kind !== SyntaxKind.NumericLiteral)
      return false;
    const value = Number((unary.operand as ts.NumericLiteral).text.replaceAll("_", ""));
    const signed = unary.operator === SyntaxKind.MinusToken ? -value : value;
    if (Number.isSafeInteger(signed)) movImm(reg, signed, ctx);
    else movFloatImm(reg, signed, ctx);
    return true;
  }
  return expr(reg, expression, ctx);
}

//  a call to a user-defined function: arguments into rdi/rsi/rdx/rcx/r8/r9,
// near `call rel32` (patched later), result in rax.
export function evalUserCall(callExpr: ts.CallExpression, fi: number, ctx: CompilerContext, expr: Exprter): number | undefined {
  const args = typeScriptCallArguments(callExpr);
  if (args === undefined) {
    warnUnsupported(callExpr, "spread function arguments must come from array literals", ctx);
    return undefined;
  }
  if (args.length > MAX_FUNCTION_PARAM_COUNT) {
    warnUnsupported(callExpr, `functions support at most ${MAX_FUNCTION_PARAM_COUNT} arguments`, ctx);
    return undefined;
  }
  const parameterCount = ctx.funcParamCounts[fi] ?? 0;
  if (args.length !== parameterCount) {
    warnUnsupported(callExpr, `function expects ${parameterCount} arguments but got ${args.length}`, ctx);
    return undefined;
  }

  const stackSize = stackArgumentAreaSize(args.length);
  if (stackSize > 0) subImm(4, stackSize, ctx);
  for (let i = 0; i < args.length; i++) {
    // A nested call may reuse all six ABI registers. Preserve earlier register
    // arguments and add an eight-byte pad when needed to retain call alignment.
    const preservePrevious = containsCall(args[i]);
    const preserveCount = i < ARG_REG_COUNT ? i : ARG_REG_COUNT;
    const alignmentPad = preservePrevious && (preserveCount & 1) !== 0;
    if (preservePrevious) {
      if (alignmentPad) subImm(4, 8, ctx);
      for (let previous = 0; previous < preserveCount; previous++)
        pushReg(argRegister(previous), ctx);
    }
    const stackArgument = i >= ARG_REG_COUNT;
    const destination = stackArgument ? CALL_CALL_R_RAX : argRegister(i);
    const supported = callArgument(destination, args[i], ctx, expr);
    if (preservePrevious) {
      for (let previous = preserveCount - 1; previous >= 0; previous--)
        popReg(argRegister(previous), ctx);
      if (alignmentPad) addImm(4, 8, ctx);
    }
    if (!supported) {
      if (stackSize > 0) addImm(4, stackSize, ctx);
      warnUnsupported(args[i], "function argument cannot be lowered", ctx);
      return undefined;
    }
    if (stackArgument)
      store(4, (i - ARG_REG_COUNT) * 8, CALL_CALL_R_RAX, ctx);
  }

  recordCall(call(ctx), fi, ctx);
  if (stackSize > 0) addImm(4, stackSize, ctx);
  checkCallException(ctx);
  return CALL_CALL_R_RAX;
}
