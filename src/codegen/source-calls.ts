import { SyntaxKind } from "../parser/syntax";
import { readInternText, readNameLocation, readNumericConstant } from "../name";
import { readU32 } from "./args";
import {
  cmpJccFalse, cmp, cvtsi2sd, jccFalse, jmp, movImm, movQRegFromXmm,
  movQXmmFromReg, movReg, patchJump, ucomisd,
} from "./control-flow";
import { CMP_LE, CMP_GE, CMP_NE, CMP_LT } from "./ops";
import { addWarning } from "../diagnostic";
import { maxTableExpressions } from "../plugins/math";
import { isIntegerExpression } from "./eval-integers";
import { isFloatTableExpression } from "./arith";
import { cStringEndsWith, cStringIncludes, cStringSliceWithoutSuffix, cStringStartsWith } from "./string";
import type { AstTable } from "../parser/ast";
import { astText, astLiteralText, astNameId, astTextEquals } from "./ast-text";
import { numericLiteralValue } from "../parser/ast";
import type { CompilerContext } from "./context";
import { loadNameLocation } from "./local-storage";
import { bunArg } from "./call-arguments";
import { argvIndex } from "./eval-strings";
import { pluginCall } from "./source-plugin-calls";
import { sourceArrayMethodCall } from "./array";

type TableExpressionEvaluator = (
  dest: number, table: AstTable, ctx: CompilerContext, index: number,
) => boolean;
type NamespaceFunctionResolver = (
  table: AstTable, receiver: number, property: number, ctx: CompilerContext,
) => number;

const CALL_CALL_R_RAX = 0;

function stringStartsWith(dest: number, table: AstTable, callIndex: number, ctx: CompilerContext): boolean {
  const callee = table.firstChildren[callIndex];
  if (callee === -1 || table.kinds[callee] !== SyntaxKind.PropertyAccessExpression) return false;
  const receiver = table.firstChildren[callee];
  const property = receiver === -1 ? -1 : table.nextSiblings[receiver];
  if (receiver === -1 || property === -1 || astTextEquals(table, property, "startsWith") !== true) return false;
  const argument = table.nextSiblings[callee];
  if (argument === -1 || table.nextSiblings[argument] !== -1 ||
      (table.kinds[argument] !== SyntaxKind.StringLiteral &&
       table.kinds[argument] !== SyntaxKind.NoSubstitutionTemplateLiteral)) return false;

  const prefix = astLiteralText(table, argument);
  if (table.kinds[receiver] === SyntaxKind.StringLiteral ||
      table.kinds[receiver] === SyntaxKind.NoSubstitutionTemplateLiteral) {
    const valueText = astLiteralText(table, receiver);
    movImm(dest, valueText.startsWith(prefix) ? 1 : 0, ctx);
    return true;
  }

  // Direct Bun.argv[n] is a runtime C string even though its receiver is an
  // ElementAccessExpression rather than a plugin namespace identifier.
  const argv = argvIndex(table, receiver);
  if (argv !== undefined) {
    bunArg(CALL_CALL_R_RAX, argv, ctx);
    return cStringStartsWith(dest, CALL_CALL_R_RAX, prefix, ctx);
  }

  if (table.kinds[receiver] !== SyntaxKind.Identifier) return false;
  const id = astNameId(table, receiver, ctx);
  if (id === -1) return false;

  // A compile-time string binding can be folded without loading a runtime
  // register; runtime strings use their tracked local/global storage.
  const stored = readU32(ctx.stringVals, id);
  if (stored !== undefined && stored !== 0) {
    const value = readInternText(stored - 1, ctx);
    if (value === undefined) return false;
    movImm(dest, value.startsWith(prefix) ? 1 : 0, ctx);
    return true;
  }

  const location = readNameLocation(id, ctx);
  if (!location) return false;
  const base = location.kind === "global" && location.register !== undefined
    ? location.register : CALL_CALL_R_RAX;
  if (!(location.kind === "global" && location.register !== undefined))
    loadNameLocation(base, location, ctx.functionFrame ?? undefined, ctx);
  return cStringStartsWith(dest, base, prefix, ctx);
}

function stringEndsWith(dest: number, table: AstTable, callIndex: number, ctx: CompilerContext): boolean {
  const callee = table.firstChildren[callIndex];
  if (callee === -1 || table.kinds[callee] !== SyntaxKind.PropertyAccessExpression) return false;
  const receiver = table.firstChildren[callee];
  const property = receiver === -1 ? -1 : table.nextSiblings[receiver];
  if (receiver === -1 || property === -1 || astTextEquals(table, property, "endsWith") !== true) return false;
  const argument = table.nextSiblings[callee];
  if (argument === -1 || table.nextSiblings[argument] !== -1 ||
      (table.kinds[argument] !== SyntaxKind.StringLiteral &&
       table.kinds[argument] !== SyntaxKind.NoSubstitutionTemplateLiteral)) return false;

  const suffix = astLiteralText(table, argument);
  if (table.kinds[receiver] === SyntaxKind.StringLiteral ||
      table.kinds[receiver] === SyntaxKind.NoSubstitutionTemplateLiteral) {
    movImm(dest, astLiteralText(table, receiver).endsWith(suffix) ? 1 : 0, ctx);
    return true;
  }
  if (table.kinds[receiver] !== SyntaxKind.Identifier) return false;

  const id = astNameId(table, receiver, ctx);
  if (id === -1) return false;
  const stored = readU32(ctx.stringVals, id);
  if (stored !== undefined && stored !== 0) {
    const value = readInternText(stored - 1, ctx);
    if (value === undefined) return false;
    movImm(dest, value.endsWith(suffix) ? 1 : 0, ctx);
    return true;
  }

  const location = readNameLocation(id, ctx);
  if (!location) return false;
  const base = location.kind === "global" && location.register !== undefined
    ? location.register : CALL_CALL_R_RAX;
  if (!(location.kind === "global" && location.register !== undefined))
    loadNameLocation(base, location, ctx.functionFrame ?? undefined, ctx);
  return cStringEndsWith(dest, base, suffix, ctx);
}

function stringIncludes(dest: number, table: AstTable, callIndex: number, ctx: CompilerContext): boolean {
  const callee = table.firstChildren[callIndex];
  if (callee === -1 || table.kinds[callee] !== SyntaxKind.PropertyAccessExpression) return false;
  const receiver = table.firstChildren[callee];
  const property = receiver === -1 ? -1 : table.nextSiblings[receiver];
  if (receiver === -1 || property === -1 || astTextEquals(table, property, "includes") !== true) return false;
  const argument = table.nextSiblings[callee];
  if (argument === -1 || table.nextSiblings[argument] !== -1 ||
      (table.kinds[argument] !== SyntaxKind.StringLiteral &&
       table.kinds[argument] !== SyntaxKind.NoSubstitutionTemplateLiteral)) return false;

  const needle = astLiteralText(table, argument);
  if (table.kinds[receiver] === SyntaxKind.StringLiteral ||
      table.kinds[receiver] === SyntaxKind.NoSubstitutionTemplateLiteral) {
    movImm(dest, astLiteralText(table, receiver).includes(needle) ? 1 : 0, ctx);
    return true;
  }

  const argv = argvIndex(table, receiver);
  if (argv !== undefined) {
    bunArg(CALL_CALL_R_RAX, argv, ctx);
    return cStringIncludes(dest, CALL_CALL_R_RAX, needle, ctx);
  }

  if (table.kinds[receiver] !== SyntaxKind.Identifier) return false;
  const id = astNameId(table, receiver, ctx);
  if (id === -1) return false;
  const stored = readU32(ctx.stringVals, id);
  if (stored !== undefined && stored !== 0) {
    const value = readInternText(stored - 1, ctx);
    if (value === undefined) return false;
    movImm(dest, value.includes(needle) ? 1 : 0, ctx);
    return true;
  }

  const location = readNameLocation(id, ctx);
  if (!location) return false;
  const base = location.kind === "global" && location.register !== undefined
    ? location.register : CALL_CALL_R_RAX;
  if (!(location.kind === "global" && location.register !== undefined))
    loadNameLocation(base, location, ctx.functionFrame ?? undefined, ctx);
  return cStringIncludes(dest, base, needle, ctx);
}

function sourceStringSlice(
  dest: number, table: AstTable, callIndex: number, ctx: CompilerContext,
  evaluate: TableExpressionEvaluator | undefined,
): boolean {
  if (evaluate === undefined) return false;
  const callee = table.firstChildren[callIndex];
  if (callee < 0 || table.kinds[callee] !== SyntaxKind.PropertyAccessExpression) return false;
  const receiver = table.firstChildren[callee];
  const property = receiver < 0 ? -1 : table.nextSiblings[receiver];
  if (receiver < 0 || property < 0 || !astTextEquals(table, property, "slice")) return false;

  const start = table.nextSiblings[callee];
  const end = start < 0 ? -1 : table.nextSiblings[start];
  if (start < 0 || end < 0 || table.nextSiblings[end] !== -1 ||
      table.kinds[start] !== SyntaxKind.NumericLiteral || numericLiteralValue(table, start) !== 0)
    return false;

  let negativeEnd: number | undefined;
  if (table.kinds[end] === SyntaxKind.PrefixUnaryExpression &&
      table.operatorKinds[end] === SyntaxKind.MinusToken) {
    const literal = table.firstChildren[end];
    if (literal >= 0 && table.kinds[literal] === SyntaxKind.NumericLiteral)
      negativeEnd = -numericLiteralValue(table, literal);
  } else if (table.kinds[end] === SyntaxKind.NumericLiteral) {
    negativeEnd = numericLiteralValue(table, end);
  }
  const suffixLength = negativeEnd === undefined ? 0 : -negativeEnd;
  if (suffixLength !== 3 && suffixLength !== 4) return false;

  // Evaluate the receiver independently into r7; the slice emitter preserves
  // it while allocating the new NUL-terminated path buffer.
  if (!evaluate(7, table, ctx, receiver)) return false;
  return cStringSliceWithoutSuffix(dest, 7, suffixLength, ctx);
}

function conditionalJump(opcode: number, ctx: CompilerContext): number {
  ctx.instructs.push(0x0f, opcode, 0, 0, 0, 0);
  return ctx.instructs.length - 4;
}

function emitFloatToInteger(destination: number, source: number, ctx: CompilerContext): void {
  // cvttsd2si r64, xmm0
  ctx.instructs.push(0xf2, 0x4c, 0x0f, 0x2c, 0xc0 | ((destination & 7) << 3) | (source & 7));
}

function emitFloatExponent(valueRegister: number, ctx: CompilerContext): void {
  // XMM0 retains the original value; valueRegister receives its exponent bits.
  movQRegFromXmm(valueRegister, 0, ctx);
  ctx.instructs.push(
    valueRegister >= 8 ? 0x49 : 0x48, 0xc1, 0xe8 | (valueRegister & 7), 0x34,
    valueRegister >= 8 ? 0x49 : 0x48, 0x81, 0xe0 | (valueRegister & 7),
    0xff, 0x07, 0x00, 0x00,
  );
}

function numberPredicate(
  dest: number, table: AstTable, callIndex: number, ctx: CompilerContext,
  evaluate?: TableExpressionEvaluator,
): boolean {
  const callee = table.firstChildren[callIndex];
  if (callee === -1 || table.kinds[callee] !== SyntaxKind.PropertyAccessExpression) return false;
  const receiver = table.firstChildren[callee];
  const property = receiver === -1 ? -1 : table.nextSiblings[receiver];
  if (receiver === -1 || property === -1 || astTextEquals(table, receiver, "Number") !== true) return false;
  const method = astTextEquals(table, property, "isSafeInteger") ? 1 :
    astTextEquals(table, property, "isInteger") ? 2 :
      astTextEquals(table, property, "isFinite") ? 3 : 0;
  if (method === 0) return false;
  const argument = table.nextSiblings[callee];
  if (argument === -1 || table.nextSiblings[argument] !== -1) return false;

  let constant: number | undefined;
  let valueId = -1;
  let valueRegister = dest === 10 ? 11 : 10;
  let isFloat = false;
  if (table.kinds[argument] === SyntaxKind.NumericLiteral) {
    constant = numericLiteralValue(table, argument);
  } else if (table.kinds[argument] === SyntaxKind.Identifier) {
    valueId = astNameId(table, argument, ctx);
    constant = astTextEquals(table, argument, "Infinity") ? Infinity :
      astTextEquals(table, argument, "NaN") ? NaN : readNumericConstant(valueId, ctx);
    if (constant === undefined) {
      const location = readNameLocation(valueId, ctx);
      if (location) loadNameLocation(valueRegister, location, ctx.functionFrame ?? undefined, ctx);
      else if (!evaluate || !evaluate(valueRegister, table, ctx, argument)) return false;
      isFloat = !!ctx.floatVars[valueId];
    }
  } else {
    return false;
  }

  if (constant !== undefined) {
    const result = method === 1 ? Number.isSafeInteger(constant) :
      method === 2 ? Number.isInteger(constant) : Number.isFinite(constant);
    movImm(dest, result ? 1 : 0, ctx);
    return true;
  }

  const storedString = valueId < 0 ? undefined : readU32(ctx.stringVals, valueId);
  if (valueId >= 0 && (ctx.booleanVars[valueId] || ctx.objectLayouts[valueId] !== undefined ||
      ctx.bufferSizes[valueId] !== undefined || ctx.runtimeStringVars[valueId] ||
      (storedString !== undefined && storedString !== 0))) return false;

  if (!isFloat) {
    if (method === 2 || method === 3) {
      movImm(dest, 1, ctx);
      return true;
    }
    const bound = valueRegister === 10 ? 11 : 10;
    movImm(dest, 1, ctx);
    movImm(bound, Number.MAX_SAFE_INTEGER, ctx);
    cmp({ reg: valueRegister }, { reg: bound }, ctx);
    const tooHigh = jccFalse(cmpJccFalse(CMP_LE), ctx);
    movImm(bound, -Number.MAX_SAFE_INTEGER, ctx);
    cmp({ reg: valueRegister }, { reg: bound }, ctx);
    const tooLow = jccFalse(cmpJccFalse(CMP_GE), ctx);
    const done = jmp(ctx);
    const fail = ctx.instructs.length;
    patchJump(tooHigh, fail, ctx);
    patchJump(tooLow, fail, ctx);
    movImm(dest, 0, ctx);
    patchJump(done, ctx.instructs.length, ctx);
    return true;
  }

  if (isFloat && method === 1) return false;
  movQXmmFromReg(0, valueRegister, ctx);
  const integerRegister = valueRegister === 10 ? 11 : 10;
  if (method === 3) {
    emitFloatExponent(valueRegister, ctx);
    movImm(dest, 1, ctx);
    cmp({ reg: valueRegister }, { imm: 0x7ff }, ctx);
    const notFinite = jccFalse(cmpJccFalse(CMP_NE), ctx);
    const done = jmp(ctx);
    const fail = ctx.instructs.length;
    patchJump(notFinite, fail, ctx);
    movImm(dest, 0, ctx);
    patchJump(done, ctx.instructs.length, ctx);
    return true;
  }

  if (method === 2) {
    movImm(dest, 0, ctx);
    emitFloatExponent(valueRegister, ctx);
    cmp({ reg: valueRegister }, { imm: 0x7ff }, ctx);
    const notFinite = jccFalse(cmpJccFalse(CMP_NE), ctx);
    cmp({ reg: valueRegister }, { imm: 1075 }, ctx);
    const integralMagnitude = jccFalse(cmpJccFalse(CMP_LT), ctx);
    emitFloatToInteger(integerRegister, 0, ctx);
    cvtsi2sd(1, integerRegister, ctx);
    ucomisd(0, 1, ctx);
    const unordered = conditionalJump(0x8a, ctx);
    const fractional = conditionalJump(0x85, ctx);
    movImm(dest, 1, ctx);
    const doneSmall = jmp(ctx);
    const large = ctx.instructs.length;
    patchJump(integralMagnitude, large, ctx);
    movImm(dest, 1, ctx);
    const doneLarge = jmp(ctx);
    const fail = ctx.instructs.length;
    patchJump(notFinite, fail, ctx);
    patchJump(unordered, fail, ctx);
    patchJump(fractional, fail, ctx);
    movImm(dest, 0, ctx);
    const end = ctx.instructs.length;
    patchJump(doneSmall, end, ctx);
    patchJump(doneLarge, end, ctx);
    return true;
  }

  // Number.isSafeInteger(float): reject non-finite, fractional, and out-of-range values.
  movImm(dest, 0, ctx);
  emitFloatExponent(valueRegister, ctx);
  cmp({ reg: valueRegister }, { imm: 0x7ff }, ctx);
  const notFinite = jccFalse(cmpJccFalse(CMP_NE), ctx);
  emitFloatToInteger(integerRegister, 0, ctx);
  cvtsi2sd(1, integerRegister, ctx);
  ucomisd(0, 1, ctx);
  const unordered = conditionalJump(0x8a, ctx);
  const fractional = conditionalJump(0x85, ctx);
  movImm(valueRegister, Number.MAX_SAFE_INTEGER, ctx);
  cmp({ reg: integerRegister }, { reg: valueRegister }, ctx);
  const tooHigh = jccFalse(cmpJccFalse(CMP_LE), ctx);
  movImm(valueRegister, -Number.MAX_SAFE_INTEGER, ctx);
  cmp({ reg: integerRegister }, { reg: valueRegister }, ctx);
  const tooLow = jccFalse(cmpJccFalse(CMP_GE), ctx);
  movImm(dest, 1, ctx);
  const done = jmp(ctx);
  const fail = ctx.instructs.length;
  patchJump(notFinite, fail, ctx);
  patchJump(unordered, fail, ctx);
  patchJump(fractional, fail, ctx);
  patchJump(tooHigh, fail, ctx);
  patchJump(tooLow, fail, ctx);
  patchJump(done, ctx.instructs.length, ctx);
  return true;
}


function sourceMathMax(
  dest: number, table: AstTable, index: number, ctx: CompilerContext,
  evaluate: TableExpressionEvaluator,
): boolean | undefined {
  const callee = table.firstChildren[index];
  if (callee === -1 || table.kinds[callee] !== SyntaxKind.PropertyAccessExpression) return undefined;
  const receiver = table.firstChildren[callee];
  const property = receiver === -1 ? -1 : table.nextSiblings[receiver];
  if (receiver === -1 || property === -1 ||
      table.kinds[receiver] !== SyntaxKind.Identifier ||
      astTextEquals(table, receiver, "Math") !== true || astTextEquals(table, property, "max") !== true) return undefined;
  const args: number[] = [];
  for (let arg = table.nextSiblings[callee]; arg !== -1; arg = table.nextSiblings[arg])
    args.push(arg);
  const result = maxTableExpressions(args, table, ctx, evaluate, isIntegerExpression, isFloatTableExpression);
  if (result === undefined) {
    addWarning(ctx, "Math.max arguments must have a known integer or float representation");
    return false;
  }
  if (result !== dest) movReg(dest, result, ctx);
  return true;
}

export function sourceCall(
  dest: number, table: AstTable, index: number, ctx: CompilerContext, statement: boolean,
  evaluate: TableExpressionEvaluator | undefined,
  resolveNamespaceFunction: NamespaceFunctionResolver,
): boolean {
  const mathMax = evaluate ? sourceMathMax(dest, table, index, ctx, evaluate) : undefined;
  if (mathMax !== undefined) return mathMax;
  return stringStartsWith(dest, table, index, ctx) ||
    stringIncludes(dest, table, index, ctx) ||
    stringEndsWith(dest, table, index, ctx) ||
    sourceStringSlice(dest, table, index, ctx, evaluate) ||
    numberPredicate(dest, table, index, ctx, evaluate) ||
    (!!evaluate && sourceArrayMethodCall(dest, table, index, ctx, statement, evaluate)) ||
    (!!evaluate && pluginCall(dest, table, table.firstChildren[index], ctx, statement, evaluate, resolveNamespaceFunction));
}

