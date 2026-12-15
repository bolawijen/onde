import type * as ts from "typescript";
import { SyntaxKind, syntaxKindName } from "../parser/syntax";
import { identifierText } from "../parser/identifier";
import { namespaceConstant, namespaceFunction } from "./context";
import type { CompilerContext } from "./context";
import { readIntern, readNameLocation, readNumericConstant, writeIntern, writeNameLocation } from "../name";
import { writeU32 } from "./args";
import {
  cmpJccFalse, addImm, addReg, cmp, divMod, imulImm,
  imulReg, jccFalse, jmp, loadByte, loadElem, loadElemIndexed,
  movImm, movReg, neg, popReg, pushReg,
  movFloatImm, floatNeg, storeElem, storeElemImm, storeElemIndexed,
  subImm, subReg, patchJump, 
} from "./control-flow";
import type { Operand } from "./control-flow";
import type { BinOp, CmpOp } from "./ops";
import { BIN_ADD, BIN_SUB, BIN_MUL, BIN_DIV, BIN_MOD, CMP_EQ, CMP_NE, CMP_LT, CMP_LE, CMP_GT, CMP_GE, binOpOf, cmpOpOf, compoundOpOf, swapCmp } from "./ops";
import {
  allocArray, allocBlob, blobCall, dataAddr, stringAddr,
  evalString, getBlob, getBuffer, blobLength, blobType, bufferLength, bufferSize, bufferSigned, numericLiteral, internBytes,
  objectPropertySlot, PROP_OBJECT,
} from "./tables";
import { allocTypedArray, allocTypedArrayByName } from "./bytes";
import { funcIndex } from "./functions";
import { loadNameLocation, storeNameLocation } from "./local-storage";
import { warnUnsupported } from "../diagnostic";
import { floatAssignment, floatValue, isFloatExpression } from "./arith";
import { objectAccess, objectAssignments, initializeObject, allocateObject, storeObjectProperty } from "./object";
import { initializeArray, bufferLoad, bufferStore } from "./array";
import { materializeObjectLiteral } from "./object-literal";
import { stringChar } from "./string";
import { AST_FLAG_CONST, AST_FLAG_EXPORTED } from "../parser/ast";
import type { AstTable } from "../parser/ast";
import { astText } from "./ast-text";
import { operatorText } from "../parser/ast";

// Scratch registers used to materialise intermediate results. Variables live
// in r12+, so rax/r10/r11 are free for temporaries (r11 doubles as a nested
// right-hand-side slot, r10 holds a divisor for the implicit-division form).
export const R_RAX = 0;
const R_R10 = 10;
const R_R11 = 11;

function variableDestination(nameId: number, ctx: CompilerContext): number | undefined {
  const location = writeNameLocation(nameId, ctx);
  if (location?.kind === "local") return R_R10;
  return location?.kind === "global" ? location.register ?? R_R10 : undefined;
}

function assignmentDestination(nameId: number, ctx: CompilerContext): number | undefined {
  const location = readNameLocation(nameId, ctx);
  if (location?.kind === "global") return location.register ?? R_R10;
  return location?.kind === "local" ? R_R10 : variableDestination(nameId, ctx);
}

function commitVariableDestination(nameId: number, source: number, ctx: CompilerContext): void {
  const location = readNameLocation(nameId, ctx);
  if (location) storeNameLocation(location, source, ctx.functionFrame ?? undefined, ctx);
}

function loadVariableDestination(nameId: number, destination: number, ctx: CompilerContext): void {
  const location = readNameLocation(nameId, ctx);
  if (location) loadNameLocation(destination, location, ctx.functionFrame ?? undefined, ctx);
}

function nameValueRegister(nameId: number, scratch: number, ctx: CompilerContext): number | undefined {
  const location = readNameLocation(nameId, ctx);
  if (location?.kind === "global" && location.register !== undefined) return location.register;
  if (location) {
    loadNameLocation(scratch, location, ctx.functionFrame ?? undefined, ctx);
    return scratch;
  }
  return undefined;
}

function literalNullishness(expr: ts.Expression): boolean | undefined {
  if (expr.kind === SyntaxKind.ParenthesizedExpression)
    return literalNullishness((expr as ts.ParenthesizedExpression).expression);
  if (expr.kind === SyntaxKind.NullKeyword) return true;
  if (expr.kind === SyntaxKind.Identifier && identifierText(expr as ts.Identifier) === "undefined") return true;
  if ([
    SyntaxKind.StringLiteral, SyntaxKind.NoSubstitutionTemplateLiteral, SyntaxKind.NumericLiteral,
    SyntaxKind.TrueKeyword, SyntaxKind.FalseKeyword, SyntaxKind.ArrayLiteralExpression,
    SyntaxKind.ObjectLiteralExpression, SyntaxKind.FunctionExpression, SyntaxKind.ArrowFunction,
  ].includes(expr.kind)) return false;
  return undefined;
}

import { bunArgIndex, containsDivMod, bunArg, nativeCall, nativeUserCall, lowerCall } from "./calls";
import { nativeTypeof, typeofExpression } from "./calls";
import { resolveCondition as resolveConditionImpl, resolveOperand } from "./conditions";

function evaluateFloatExpression(expression: ts.Expression, ctx: CompilerContext): boolean {
  return floatValue(expression, ctx, expr, lowerCall);
}

// Evaluate `expr` and leave its value in register `dest`.
function objectReturnParamLayout(table: AstTable, callee: number, paramIndex: number, ctx: CompilerContext): number {
  if (paramIndex < 0) return -1;
  let argument = table.nextSiblings[callee];
  for (let i = 0; i < paramIndex && argument !== -1; i++) argument = table.nextSiblings[argument];
  if (argument === -1 || table.kinds[argument] !== SyntaxKind.Identifier) return -1;
  return readIntern(astText(table, argument), ctx) < 0
    ? -1
    : (ctx.objectLayouts[readIntern(astText(table, argument), ctx)] ?? -1);
}

function objectReturnMember(table: AstTable, callee: number, ctx: CompilerContext): number {
  const namespaceId = readIntern(astText(table, table.firstChildren[callee]), ctx);
  const memberId = readIntern(astText(table, table.nextSiblings[table.firstChildren[callee]]), ctx);
  if (namespaceId < 0 || memberId < 0) return -1;
  return namespaceFunction(namespaceId, memberId, ctx) ??
    funcIndex(astText(table, table.nextSiblings[table.firstChildren[callee]]), ctx);
}

function objectReturnLayout(table: AstTable, call: number, ctx: CompilerContext): number {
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

function nativeBinOp(operator: string): BinOp | undefined {
  switch (operator) {
    case "+": return BIN_ADD;
    case "-": return BIN_SUB;
    case "*": return BIN_MUL;
    case "/": return BIN_DIV;
    case "%": return BIN_MOD;
    default: return undefined;
  }
}

function nativeStringValue(table: AstTable, index: number, ctx: CompilerContext): boolean {
  const kind = table.kinds[index];
  if (kind === SyntaxKind.StringLiteral || kind === SyntaxKind.NoSubstitutionTemplateLiteral ||
      kind === SyntaxKind.TemplateExpression) return true;
  if (kind === SyntaxKind.ParenthesizedExpression)
    return nativeStringValue(table, table.firstChildren[index], ctx);
  if (kind === SyntaxKind.Identifier)
    return !!ctx.runtimeStringVars[readIntern(astText(table, index), ctx)];
  return false;
}

function nativeBooleanOperandSupported(table: AstTable, index: number, ctx: CompilerContext): boolean {
  while (table.kinds[index] === SyntaxKind.ParenthesizedExpression)
    index = table.firstChildren[index];
  const kind = table.kinds[index];
  if (kind === SyntaxKind.NumericLiteral || kind === SyntaxKind.TrueKeyword ||
      kind === SyntaxKind.FalseKeyword) return true;
  if (kind === SyntaxKind.Identifier) {
    const name = astText(table, index);
    const id = readIntern(name, ctx);
    return name === "undefined" || nativeConstantIdentifier(table, index, ctx) !== undefined ||
      id >= 0 && (readNameLocation(id, ctx) !== undefined || readNameId(id, ctx) !== undefined);
  }
  if (kind === SyntaxKind.PrefixUnaryExpression && (operatorText(table, index) === "+" || operatorText(table, index) === "-"))
    return nativeBooleanOperandSupported(table, table.firstChildren[index], ctx);
  return false;
}

function nativeBooleanConditionSupported(table: AstTable, index: number, ctx: CompilerContext): boolean {
  while (table.kinds[index] === SyntaxKind.ParenthesizedExpression)
    index = table.firstChildren[index];
  if (table.kinds[index] !== SyntaxKind.BinaryExpression) return nativeBooleanOperandSupported(table, index, ctx);
  const left = table.firstChildren[index];
  const right = table.nextSiblings[left];
  const operator = operatorText(table, index);
  if (operator === "&&" || operator === "||")
    return nativeBooleanConditionSupported(table, left, ctx) &&
      nativeBooleanConditionSupported(table, right, ctx);
  if (operator === "==" || operator === "===" || operator === "!=" || operator === "!==" ||
      operator === "<" || operator === "<=" || operator === ">" || operator === ">=")
    return nativeBooleanOperandSupported(table, left, ctx) &&
      nativeBooleanOperandSupported(table, right, ctx);
  return false;
}

function nativeNeedsRaxSave(table: AstTable, index: number): boolean {
  if (table.kinds[index] === SyntaxKind.CallExpression) return true;
  if (table.kinds[index] === SyntaxKind.BinaryExpression) {
    const operator = operatorText(table, index);
    if (operator === "/" || operator === "%") return true;
  }
  for (let child = table.firstChildren[index]; child !== -1; child = table.nextSiblings[child])
    if (nativeNeedsRaxSave(table, child)) return true;
  return false;
}

function nativeConstantIdentifier(table: AstTable, index: number, ctx: CompilerContext): number | undefined {
  const name = astText(table, index);
  if (name === "undefined" || name === "NaN") return Number.NaN;
  if (name === "Infinity") return Number.POSITIVE_INFINITY;
  return readNumericConstant(readIntern(name, ctx), ctx);
}

function nativeConstantPrefix(table: AstTable, index: number, ctx: CompilerContext): number | undefined {
  const operator = operatorText(table, index);
  const value = nativeConstantNumber(table, table.firstChildren[index], ctx);
  if (value === undefined) return undefined;
  if (operator === "+") return value;
  if (operator === "-") return -value;
  return undefined;
}

function nativeConstantBinaryValue(left: number, right: number, operator: string): number | undefined {
  if (operator === "+") return left + right;
  if (operator === "-") return left - right;
  if (operator === "*") return left * right;
  if (operator === "/") return left / right;
  if (operator === "%") return left % right;
  if (operator === "|") return left | right;
  if (operator === "&") return left & right;
  if (operator === "^") return left ^ right;
  if (operator === "<<") return left << right;
  if (operator === ">>") return left >> right;
  if (operator === ">>>") return left >>> right;
  return undefined;
}

function nativeConstantBinary(table: AstTable, index: number, ctx: CompilerContext): number | undefined {
  const leftValue = nativeConstantNumber(table, table.firstChildren[index], ctx);
  const rightValue = nativeConstantNumber(table, table.nextSiblings[table.firstChildren[index]], ctx);
  if (leftValue === undefined || rightValue === undefined) return undefined;
  return nativeConstantBinaryValue(leftValue, rightValue, operatorText(table, index));
}

export function nativeConstantNumber(table: AstTable, index: number, ctx: CompilerContext): number | undefined {
  const kind = table.kinds[index];
  if (kind === SyntaxKind.NumericLiteral)
    return Number(astText(table, index).replace(/_/g, ""));
  if (kind === SyntaxKind.StringLiteral || kind === SyntaxKind.NoSubstitutionTemplateLiteral ||
      kind === SyntaxKind.TrueKeyword || kind === SyntaxKind.FalseKeyword || kind === SyntaxKind.NullKeyword)
    return Number.NaN;
  if (kind === SyntaxKind.Identifier)
    return nativeConstantIdentifier(table, index, ctx);
  if (kind === SyntaxKind.ParenthesizedExpression)
    return nativeConstantNumber(table, table.firstChildren[index], ctx);
  if (kind === SyntaxKind.PrefixUnaryExpression)
    return nativeConstantPrefix(table, index, ctx);
  if (kind === SyntaxKind.BinaryExpression)
    return nativeConstantBinary(table, index, ctx);
  return undefined;
}

function setIntegerVar(ctx: CompilerContext, nameId: number, isInteger: boolean): void {
  if (nameId >= ctx.integerVars.length) {
    let nextLength = ctx.integerVars.length * 2;
    if (nextLength < 16) nextLength = 16;
    if (nextLength < nameId + 1) nextLength = nameId + 1;
    const next = new Uint8Array(nextLength);
    next.set(ctx.integerVars);
    ctx.integerVars = next;
  }
  ctx.integerVars[nameId] = isInteger ? 1 : 0;
}

function nativeIntegerPrefixExpression(table: AstTable, index: number, ctx: CompilerContext): boolean {
  const operator = operatorText(table, index);
  return (operator === "+" || operator === "-") &&
    nativeIntegerExpression(table, table.firstChildren[index], ctx);
}

function nativeIntegerBinaryExpression(table: AstTable, index: number, ctx: CompilerContext): boolean {
  const left = table.firstChildren[index];
  const right = table.nextSiblings[left];
  const operator = operatorText(table, index);
  return (operator === "+" || operator === "-" || operator === "*" || operator === "%") &&
    nativeIntegerExpression(table, left, ctx) && nativeIntegerExpression(table, right, ctx);
}

function nativeIntegerPropertyExpression(table: AstTable, index: number): boolean {
  const receiver = table.firstChildren[index];
  const property = receiver === -1 ? -1 : table.nextSiblings[receiver];
  // A property named length is numeric; expression lowering still decides
  // whether the particular receiver can be read.
  return property !== -1 && astText(table, property) === "length";
}

function nativeIntegerExpression(table: AstTable, index: number, ctx: CompilerContext): boolean {
  return nativeIntegerConstantExpression(table, index, ctx) ||
    nativeIntegerKindExpression(table, index, ctx);
}

function nativeIntegerConstantExpression(table: AstTable, index: number, ctx: CompilerContext): boolean {
  const constant = nativeConstantNumber(table, index, ctx);
  return constant !== undefined && Number.isSafeInteger(constant);
}

function nativeIntegerKindExpression(table: AstTable, index: number, ctx: CompilerContext): boolean {
  switch (table.kinds[index]) {
    case SyntaxKind.Identifier:
      return nativeIntegerIdentifierExpression(table, index, ctx);
    case SyntaxKind.ParenthesizedExpression:
      return nativeIntegerExpression(table, table.firstChildren[index], ctx);
    case SyntaxKind.PrefixUnaryExpression:
      return nativeIntegerPrefixExpression(table, index, ctx);
    case SyntaxKind.BinaryExpression:
      return nativeIntegerBinaryExpression(table, index, ctx);
    case SyntaxKind.PropertyAccessExpression:
      return nativeIntegerPropertyExpression(table, index);
    default:
      return false;
  }
}

function nativeIntegerIdentifierExpression(table: AstTable, index: number, ctx: CompilerContext): boolean {
  const id = readIntern(astText(table, index), ctx);
  return id >= 0 && ctx.integerVars[id] === 1;
}

function nativeIsSafeIntegerArgument(table: AstTable, index: number): number | undefined {
  const callee = table.firstChildren[index];
  if (callee === -1 || table.kinds[callee] !== SyntaxKind.PropertyAccessExpression) return undefined;
  const receiver = table.firstChildren[callee];
  if (receiver === -1 || table.kinds[receiver] !== SyntaxKind.Identifier ||
      astText(table, receiver) !== "Number") return undefined;
  const property = table.nextSiblings[receiver];
  if (property === -1 || astText(table, property) !== "isSafeInteger") return undefined;
  return table.nextSiblings[callee];
}

function lowerNativeSafeIntegerConstant(dest: number, table: AstTable, argument: number, ctx: CompilerContext): boolean | undefined {
  const value = argument === -1 ? Number.NaN : nativeConstantNumber(table, argument, ctx);
  if (value === undefined) return undefined;
  movImm(dest, Number.isSafeInteger(value) ? 1 : 0, ctx);
  return true;
}

function nativeSafeIntegerBound(dest: number, ctx: CompilerContext, limit: number, condition: number): number {
  const scratch = dest === R_R10 ? R_R11 : R_R10;
  movImm(scratch, limit, ctx);
  cmp({ reg: dest }, { reg: scratch }, ctx);
  return jccFalse(cmpJccFalse(condition), ctx);
}

function checkNativeSafeIntegerRange(dest: number, ctx: CompilerContext): void {
  const tooHigh = nativeSafeIntegerBound(dest, ctx, Number.MAX_SAFE_INTEGER, CMP_LE);
  const tooLow = nativeSafeIntegerBound(dest, ctx, Number.MIN_SAFE_INTEGER, CMP_GE);
  movImm(dest, 1, ctx);
  const done = jmp(ctx);
  const invalid = ctx.instructs.length;
  patchJump(tooHigh, invalid, ctx);
  patchJump(tooLow, invalid, ctx);
  movImm(dest, 0, ctx);
  patchJump(done, ctx.instructs.length, ctx);
}

function lowerNativeIsSafeInteger(dest: number, table: AstTable, index: number, ctx: CompilerContext): boolean {
  const argument = nativeIsSafeIntegerArgument(table, index);
  if (argument === undefined) return false;
  if (lowerNativeSafeIntegerConstant(dest, table, argument, ctx) !== undefined) return true;
  if (!nativeIntegerExpression(table, argument, ctx) || !evalExpression(dest, table, ctx, argument)) return false;
  checkNativeSafeIntegerRange(dest, ctx);
  return true;
}

function lowerNativeDivision(
  dest: number, op: BinOp, table: AstTable, right: number, ctx: CompilerContext, value: Operand | undefined,
): boolean {
  if (!value || "imm" in value) {
    if (value) movImm(dest === R_R10 ? R_R11 : R_R10, value.imm, ctx);
    else if (!evalExpression(dest === R_R10 ? R_R11 : R_R10, table, ctx, right)) return false;
    value = { reg: dest === R_R10 ? R_R11 : R_R10 };
  } else if (value.reg === R_RAX || value.reg === 2) {
    movReg(dest === R_R10 ? R_R11 : R_R10, value.reg, ctx);
    value = { reg: dest === R_R10 ? R_R11 : R_R10 };
  }
  if ("imm" in value) return false;
  divMod(dest, dest, value.reg, op === BIN_MOD, ctx);
  return true;
}

function lowerNativeArithmetic(
  dest: number, op: BinOp, table: AstTable, right: number, ctx: CompilerContext, value: Operand | undefined,
): boolean {
  if (value && "reg" in value) {
    switch (op) {
      case BIN_ADD: addReg(dest, value.reg, ctx); return true;
      case BIN_SUB: subReg(dest, value.reg, ctx); return true;
      case BIN_MUL: imulReg(dest, value.reg, ctx); return true;
    }
  }
  if (value && "imm" in value && value.imm >= -0x80000000 && value.imm <= 0x7fffffff) {
    switch (op) {
      case BIN_ADD: addImm(dest, value.imm, ctx); return true;
      case BIN_SUB: subImm(dest, value.imm, ctx); return true;
      case BIN_MUL: imulImm(dest, value.imm, ctx); return true;
    }
  }

  if (nativeNeedsRaxSave(table, right) && (dest === R_RAX || dest === R_R10 || dest === R_R11))
    pushReg(dest, ctx);
  if (value && "imm" in value)
    movImm(dest === R_R10 ? R_R11 : R_R10, value.imm, ctx);
  else if (!evalExpression(dest === R_R10 ? R_R11 : R_R10, table, ctx, right)) {
    if (nativeNeedsRaxSave(table, right) && (dest === R_RAX || dest === R_R10 || dest === R_R11))
      popReg(dest, ctx);
    return false;
  }
  if (nativeNeedsRaxSave(table, right) && (dest === R_RAX || dest === R_R10 || dest === R_R11))
    popReg(dest, ctx);

  switch (op) {
    case BIN_ADD: addReg(dest, dest === R_R10 ? R_R11 : R_R10, ctx); return true;
    case BIN_SUB: subReg(dest, dest === R_R10 ? R_R11 : R_R10, ctx); return true;
    case BIN_MUL: imulReg(dest, dest === R_R10 ? R_R11 : R_R10, ctx); return true;
  }
  return false;
}

function resolveNativeOperand(table: AstTable, right: number, dest: number, ctx: CompilerContext): Operand | undefined {
  if (table.kinds[right] === SyntaxKind.NumericLiteral &&
      Number.isSafeInteger(Number(astText(table, right).replace(/_/g, ""))))
    return { imm: Number(astText(table, right).replace(/_/g, "")) };
  if (table.kinds[right] === SyntaxKind.Identifier) {
    const constant = readNumericConstant(readIntern(astText(table, right), ctx), ctx);
    if (constant !== undefined && Number.isSafeInteger(constant)) return { imm: constant };
    const reg = nameValueRegister(readIntern(astText(table, right), ctx),
      dest === R_R10 ? R_R11 : R_R10, ctx);
    if (reg !== undefined) return { reg };
  }
  return undefined;
}

function evaluateNativeRight(
  dest: number, table: AstTable, right: number, ctx: CompilerContext, value: Operand | undefined,
): boolean {
  if (nativeNeedsRaxSave(table, right) && (dest === R_RAX || dest === R_R10 || dest === R_R11))
    pushReg(dest, ctx);
  if (value && "imm" in value) movImm(dest === R_R10 ? R_R11 : R_R10, value.imm, ctx);
  else if (!evalExpression(dest === R_R10 ? R_R11 : R_R10, table, ctx, right)) {
    if (nativeNeedsRaxSave(table, right) && (dest === R_RAX || dest === R_R10 || dest === R_R11))
      popReg(dest, ctx);
    return false;
  }
  if (nativeNeedsRaxSave(table, right) && (dest === R_RAX || dest === R_R10 || dest === R_R11))
    popReg(dest, ctx);
  return true;
}

function loadNativeDivisor(
  dest: number, table: AstTable, right: number, ctx: CompilerContext, value: Operand | undefined,
): boolean {
  if (value && "reg" in value) {
    movReg(dest === R_R10 ? R_R11 : R_R10, value.reg, ctx);
    return true;
  }
  if (value && "imm" in value) {
    movImm(dest === R_R10 ? R_R11 : R_R10, value.imm, ctx);
    return true;
  }
  return evalExpression(dest === R_R10 ? R_R11 : R_R10, table, ctx, right);
}

function applyNativeDivMod(dest: number, isMod: boolean, ctx: CompilerContext): void {
  divMod(dest, dest, dest === R_R10 ? R_R11 : R_R10, isMod, ctx);
}

function applyNativeRegisterOp(dest: number, op: BinOp, reg: number, ctx: CompilerContext): boolean {
  switch (op) {
    case BIN_ADD: addReg(dest, reg, ctx); return true;
    case BIN_SUB: subReg(dest, reg, ctx); return true;
    case BIN_MUL: imulReg(dest, reg, ctx); return true;
  }
  return false;
}

function applyNativeImmediateOp(dest: number, op: BinOp, imm: number, ctx: CompilerContext): boolean {
  switch (op) {
    case BIN_ADD: addImm(dest, imm, ctx); return true;
    case BIN_SUB: subImm(dest, imm, ctx); return true;
    case BIN_MUL: imulImm(dest, imm, ctx); return true;
  }
  return false;
}

function applyNativeOp(dest: number, op: BinOp, table: AstTable, right: number, ctx: CompilerContext): boolean {
  const value = resolveNativeOperand(table, right, dest, ctx);
  if (op === BIN_DIV || op === BIN_MOD) {
    if (!loadNativeDivisor(dest, table, right, ctx, value)) return false;
    applyNativeDivMod(dest, op === BIN_MOD, ctx);
    return true;
  }
  if (value && "reg" in value) return applyNativeRegisterOp(dest, op, value.reg, ctx);
  if (value && "imm" in value && value.imm >= -0x80000000 && value.imm <= 0x7fffffff)
    return applyNativeImmediateOp(dest, op, value.imm, ctx);
  if (!evaluateNativeRight(dest, table, right, ctx, value)) return false;
  return applyNativeRegisterOp(dest, op, dest === R_R10 ? R_R11 : R_R10, ctx);
}

function astArgvArgument(table: AstTable, index: number): number | undefined {
  const base = table.firstChildren[index];
  const argument = table.nextSiblings[base];
  if (table.kinds[base] !== SyntaxKind.PropertyAccessExpression || table.kinds[argument] !== SyntaxKind.NumericLiteral)
    return undefined;
  const object = table.firstChildren[base];
  const property = table.nextSiblings[object];
  if (astText(table, object) !== "Bun" || astText(table, property) !== "argv") return undefined;
  return argument;
}

function astArgvIndex(table: AstTable, index: number): number | undefined {
  if (table.kinds[index] !== SyntaxKind.ElementAccessExpression) return undefined;
  const argument = astArgvArgument(table, index);
  if (argument === undefined) return undefined;
  const value = Number(astText(table, argument));
  return Number.isSafeInteger(value) && value >= 2 ? value : undefined;
}

function astStringLiteralValue(table: AstTable, index: number): string | undefined {
  if (table.kinds[index] !== SyntaxKind.StringLiteral) return undefined;
  const literal = astText(table, index);
  if (literal.length < 2 || literal[0] !== '"' && literal[0] !== "'" ||
      literal[literal.length - 1] !== literal[0]) return undefined;
  return literal.slice(1, -1);
}

function finishArgvStringEquals(dest: number, mismatches: number[], ctx: CompilerContext): void {
  movImm(dest, 1, ctx);
  const done = jmp(ctx);
  for (const mismatch of mismatches) patchJump(mismatch, ctx.instructs.length, ctx);
  movImm(dest, 0, ctx);
  patchJump(done, ctx.instructs.length, ctx);
}

function compareArgvString(dest: number, argvIndex: number, value: string, ctx: CompilerContext): void {
  bunArg(R_R10, argvIndex, ctx);
  const mismatches: number[] = [];
  for (let i = 0; i < value.length; i++) {
    loadByte(R_R11, R_R10, i, ctx);
    cmp({ reg: R_R11 }, { imm: value.charCodeAt(i) }, ctx);
    mismatches.push(jccFalse(cmpJccFalse(CMP_EQ), ctx));
  }
  loadByte(R_R11, R_R10, value.length, ctx);
  cmp({ reg: R_R11 }, { imm: 0 }, ctx);
  mismatches.push(jccFalse(cmpJccFalse(CMP_EQ), ctx));
  finishArgvStringEquals(dest, mismatches, ctx);
}

function argvStringEquals(dest: number, table: AstTable, argvIndex: number, literalIndex: number, ctx: CompilerContext): boolean {
  if (dest === R_R10 || dest === R_R11) return false;
  const value = astStringLiteralValue(table, literalIndex);
  if (value === undefined) return false;
  compareArgvString(dest, argvIndex, value, ctx);
  return true;
}

function exprImpl(dest: number, expr: ts.Expression | AstTable, ctx: CompilerContext, index = -1): boolean {
  const table = index >= 0 ? expr as AstTable : undefined;
  const kind = table ? table.kinds[index] : (expr as ts.Expression).kind;
  switch (kind) {
    case SyntaxKind.TypeOfExpression: {
      const type = table
        ? nativeTypeof(table, table.firstChildren[index], ctx)
        : typeofExpression((expr as ts.TypeOfExpression).expression, ctx);
      if (type === undefined) return false;
      stringAddr(dest, type, ctx);
      return true;
    }
    case SyntaxKind.StringLiteral: {
      const text = table ? astText(table, index).slice(1, -1) : (expr as ts.StringLiteral).text;
      stringAddr(dest, text.replace(/\\([\\'"nrt0])/g, (_, char: string) => ({ n: "\n", r: "\r", t: "\t", "0": "\0" } as Record<string, string>)[char] ?? char), ctx);
      return true;
    }
    case SyntaxKind.NoSubstitutionTemplateLiteral: {
      const text = table ? astText(table, index).slice(1, -1) : (expr as ts.NoSubstitutionTemplateLiteral).text;
      stringAddr(dest, text, ctx);
      return true;
    }
    case SyntaxKind.NumericLiteral:
      {
        const value = Number(table ? astText(table, index) : (expr as ts.NumericLiteral).text);
        if (Number.isSafeInteger(value)) movImm(dest, value, ctx);
        else movFloatImm(dest, value, ctx);
      }
      return true;

    case SyntaxKind.TrueKeyword:
      movImm(dest, 1, ctx);
      return true;

    case SyntaxKind.FalseKeyword:
      movImm(dest, 0, ctx);
      return true;

    case SyntaxKind.ArrayLiteralExpression:
      return true;

    case SyntaxKind.ObjectLiteralExpression:
      if (table) return materializeObjectLiteral(dest, table, index, ctx, (valueDest, ast, valueIndex, context) =>
        evalExpression(valueDest, ast, context, valueIndex)) !== undefined;
      return true;

    case SyntaxKind.ParenthesizedExpression:
      return table
        ? exprImpl(dest, table, ctx, table.firstChildren[index])
        : evalExpression(dest, (expr as ts.ParenthesizedExpression).expression, ctx);

    case SyntaxKind.PrefixUnaryExpression: {
      if (table) {
        const operand = table.firstChildren[index];
        const operator = operatorText(table, index);
        const isMinus = operator === "-";
        if (isMinus && table.kinds[operand] === SyntaxKind.NumericLiteral) {
          const value = -Number(astText(table, operand));
          if (Number.isSafeInteger(value)) {
            movImm(dest, value, ctx);
            return true;
          } else {
            movFloatImm(dest, value, ctx);
            return true;
          }
        }
        if (evalExpression(dest, table, ctx, operand)) {
          if (isMinus) neg(dest, ctx);
          return true;
        }
        return false;
      }
      const ue = expr as ts.PrefixUnaryExpression;
      if (ue.operator === SyntaxKind.MinusToken) {
        const literal = ue.operand.kind === SyntaxKind.NumericLiteral
          ? Number((ue.operand as ts.NumericLiteral).text) : undefined;
        if (literal !== undefined && (!Number.isSafeInteger(literal) || Object.is(literal, 0))) {
          movFloatImm(dest, literal, ctx);
          floatNeg(dest, ctx);
          return true;
        }
        if (isFloatExpression(ue.operand, ctx) && evalExpression(dest, ue.operand, ctx)) {
          floatNeg(dest, ctx);
          return true;
        }
        if (evalExpression(dest, ue.operand, ctx)) {
          neg(dest, ctx);
          return true;
        }
      }
      return false;
    }

    case SyntaxKind.Identifier: {
      const name = table ? astText(table, index) : identifierText(expr as ts.Identifier);
      if (name === "undefined") {
        movImm(dest, 0, ctx);
        return true;
      }
      const nameId = readIntern(name, ctx);
      const constant = readNumericConstant(nameId, ctx);
      if (constant !== undefined) {
        if (Number.isSafeInteger(constant)) movImm(dest, constant, ctx);
        else movFloatImm(dest, constant, ctx);
        return true;
      }
      const location = readNameLocation(nameId, ctx);
      if (location) {
        loadNameLocation(dest, location, ctx.functionFrame ?? undefined, ctx);
        return true;
      }
      return false;
    }

    case SyntaxKind.PostfixUnaryExpression:
    case SyntaxKind.PrefixUnaryExpression: {
      if (!table) {
        const unary = expr as ts.PrefixUnaryExpression | ts.PostfixUnaryExpression;
        if (unary.operator !== SyntaxKind.PlusPlusToken && unary.operator !== SyntaxKind.MinusMinusToken)
          return false;
        const increment = unary.operator === SyntaxKind.PlusPlusToken;
        return unary.operand.kind === SyntaxKind.Identifier
          ? updateNameByOne(readIntern(identifierText(unary.operand as ts.Identifier), ctx), increment, ctx)
          : updateObjectPropertyByOne(unary.operand, increment, ctx);
      }
      const operand = table.firstChildren[index];
      const operator = operatorText(table, index);
      if (operator !== "++" && operator !== "--") return false;
      const increment = operator === "++";
      if (table.kinds[operand] === SyntaxKind.Identifier)
        return updateNameByOne(readIntern(astText(table, operand), ctx), increment, ctx);
      if (table.kinds[operand] === SyntaxKind.PropertyAccessExpression)
        return updateTableObjectPropertyByOne(table, operand, increment, ctx);
      return false;
    }

    case SyntaxKind.BinaryExpression: {
      if (table) {
        const left = table.firstChildren[index];
        const right = table.nextSiblings[left];
        const operator = operatorText(table, index);
        if (operator === "===" || operator === "==") {
          const leftArgv = astArgvIndex(table, left);
          const rightArgv = astArgvIndex(table, right);
          if (leftArgv !== undefined && table.kinds[right] === SyntaxKind.StringLiteral)
            return argvStringEquals(dest, table, leftArgv, right, ctx);
          if (rightArgv !== undefined && table.kinds[left] === SyntaxKind.StringLiteral)
            return argvStringEquals(dest, table, rightArgv, left, ctx);
        }
        if (operator === "==" || operator === "===" || operator === "!=" ||
            operator === "!==" || operator === "<" || operator === "<=" ||
            operator === ">" || operator === ">=" || operator === "&&" || operator === "||") {
          if (!nativeBooleanConditionSupported(table, index, ctx)) return false;
          const condition = resolveConditionImpl(table, ctx, index);
          if (!condition) return false;
          cmp(condition.left, condition.right, ctx);
          const otherwise = jccFalse(condition.jcc, ctx);
          movImm(dest, 1, ctx);
          const done = jmp(ctx);
          patchJump(otherwise, ctx.instructs.length, ctx);
          movImm(dest, 0, ctx);
          patchJump(done, ctx.instructs.length, ctx);
          return true;
        }
        if (operator !== "??") {
          const op = nativeBinOp(operator);
          if (op === undefined || operator === "+" &&
              (nativeStringValue(table, left, ctx) || nativeStringValue(table, right, ctx))) return false;
          if (!exprImpl(dest, table, ctx, left)) return false;
          return applyNativeOp(dest, op, table, right, ctx);
        }
        if (table.kinds[left] === SyntaxKind.Identifier && astText(table, left) === "undefined")
          return exprImpl(dest, table, ctx, right);
        if (table.kinds[left] === SyntaxKind.StringLiteral || table.kinds[left] === SyntaxKind.NumericLiteral)
          return exprImpl(dest, table, ctx, left);
        if (!exprImpl(dest, table, ctx, left)) return false;
        cmp({ reg: dest }, { imm: 0 }, ctx);
        const fallback = jccFalse(cmpJccFalse(CMP_NE), ctx);
        const done = jmp(ctx);
        patchJump(fallback, ctx.instructs.length, ctx);
        if (!exprImpl(dest, table, ctx, right)) return false;
        patchJump(done, ctx.instructs.length, ctx);
        return true;
      }
      const be = expr as ts.BinaryExpression;
      if (isFloatExpression(be, ctx)) {
        if (!floatValue(be, ctx, evalExpression, lowerCall)) return false;
        if (dest !== R_RAX) movReg(dest, R_RAX, ctx);
        return true;
      }
      if (be.operatorToken.kind === SyntaxKind.QuestionQuestionToken) {
        const leftNullish = literalNullishness(be.left);
        if (leftNullish === true) return evalExpression(dest, be.right, ctx);
        if (leftNullish === false) return evalExpression(dest, be.left, ctx);
        if (!evalExpression(dest, be.left, ctx)) return false;
        cmp({ reg: dest }, { imm: 0 }, ctx);
        const useFallback = jccFalse(cmpJccFalse(CMP_NE), ctx);
        const done = jmp(ctx);
        patchJump(useFallback, ctx.instructs.length, ctx);
        if (!evalExpression(dest, be.right, ctx)) return false;
        patchJump(done, ctx.instructs.length, ctx);
        return true;
      }
      const op = binOpOf(be.operatorToken.kind);
      if (op === undefined) return false;
      if (!evalExpression(dest, be.left, ctx)) return false;
      return applyOp(dest, op, be.right, ctx);
    }

    case SyntaxKind.ConditionalExpression: {
      if (table) {
        const conditionIndex = table.firstChildren[index];
        const whenTrue = table.nextSiblings[conditionIndex];
        const whenFalse = table.nextSiblings[whenTrue];
        const condition = resolveConditionAst(table, ctx, conditionIndex);
        if (!condition) return false;
        cmp(condition.left, condition.right, ctx);
        const otherwise = jccFalse(condition.jcc, ctx);
        if (!exprImpl(dest, table, ctx, whenTrue)) return false;
        const done = jmp(ctx);
        patchJump(otherwise, ctx.instructs.length, ctx);
        if (!exprImpl(dest, table, ctx, whenFalse)) return false;
        patchJump(done, ctx.instructs.length, ctx);
        return true;
      }
      const conditional = expr as ts.ConditionalExpression;
      const condition = resolveConditionAst(conditional.condition, ctx);
      if (!condition) return false;
      cmp(condition.left, condition.right, ctx);
      const otherwise = jccFalse(condition.jcc, ctx);
      if (!evalExpression(dest, conditional.whenTrue, ctx)) return false;
      const done = jmp(ctx);
      patchJump(otherwise, ctx.instructs.length, ctx);
      if (!evalExpression(dest, conditional.whenFalse, ctx)) return false;
      patchJump(done, ctx.instructs.length, ctx);
      return true;
    }

    case SyntaxKind.CallExpression: {
      if (table)
        return lowerNativeIsSafeInteger(dest, table, index, ctx) ||
          nativeUserCall(dest, table, index, ctx, (target, source, argument) => exprImpl(target, source, ctx, argument)) ||
          nativeCall(dest, table, index, ctx);
      const result = lowerCall(expr as ts.CallExpression, ctx, evalExpression);
      if (result === undefined) return false;
      if (result !== dest) movReg(dest, result, ctx);
      return true;
    }

    case SyntaxKind.PropertyAccessExpression: {
      if (table) {
        const obj = table.firstChildren[index];
        const prop = table.nextSiblings[obj];
        if (table.kinds[obj] === SyntaxKind.Identifier) {
          const namespaceId = readIntern(astText(table, obj), ctx);
          const memberId = readIntern(astText(table, prop), ctx);
          const constantId = namespaceId === -1 || memberId === -1
            ? undefined
            : namespaceConstant(namespaceId, memberId, ctx);
          const constantValue = constantId === undefined ? undefined : readNumericConstant(constantId, ctx);
          if (constantValue !== undefined) {
            if (Number.isSafeInteger(constantValue)) movImm(dest, constantValue, ctx);
            else movFloatImm(dest, constantValue, ctx);
            return true;
          }
          const constantReg = constantId === undefined ? undefined : nameValueRegister(constantId, dest, ctx);
          if (constantReg !== undefined) {
            movReg(dest, constantReg, ctx);
            return true;
          }
        }
        if (table.kinds[obj] === SyntaxKind.Identifier && astText(table, prop) === "length") {
          const name = astText(table, obj);
          const buf = getBuffer(name, ctx);
          if (buf !== -1) {
            movImm(dest, bufferLength(buf, ctx), ctx);
            return true;
          }
        }

        // Resolve native AST property chains against the same object layouts
        // populated when the object literal was materialized.
        const properties: string[] = [];
        let current = index;
        while (table.kinds[current] === SyntaxKind.PropertyAccessExpression) {
          const receiver = table.firstChildren[current];
          const property = receiver === -1 ? -1 : table.nextSiblings[receiver];
          if (receiver === -1 || property === -1) return false;
          properties.unshift(astText(table, property));
          current = receiver;
        }
        if (properties.length > 0) {
          let layout = -1;
          let base: number | undefined;
          if (table.kinds[current] === SyntaxKind.Identifier) {
            const rootId = readIntern(astText(table, current), ctx);
            layout = rootId < 0 ? -1 : (ctx.objectLayouts[rootId] ?? -1);
            base = rootId < 0 ? undefined : nameValueRegister(rootId, 8, ctx);
          } else if (table.kinds[current] === SyntaxKind.CallExpression) {
            const callee = table.firstChildren[current];
            if (callee !== -1 && (table.kinds[callee] === SyntaxKind.Identifier ||
                table.kinds[callee] === SyntaxKind.PropertyAccessExpression)) {
              layout = objectReturnLayout(table, current, ctx);
              if (layout >= 0) {
                base = dest === R_R10 ? R_R11 : R_R10;
                if (!nativeUserCall(base, table, current, ctx, (target, ast, argument) =>
                  exprImpl(target, ast, ctx, argument))) return false;
              }
            }
          }
          if (layout >= 0 && base !== undefined) {
            for (let i = 0; i < properties.length; i++) {
              const slot = objectPropertySlot(layout, properties[i], ctx);
              if (slot < 0) return false;
              const offset = (slot - ctx.objectPropStarts[layout]) * 8;
              if (i === properties.length - 1) {
                loadElem(dest, base, offset, 8, false, ctx);
                return true;
              }
              const childLayout = ctx.objectPropObjectIds[slot];
              if (ctx.objectPropValueTypes[slot] !== PROP_OBJECT || childLayout === undefined || childLayout < 0)
                return false;
              const nextBase = base === R_R10 ? R_R11 : R_R10;
              loadElem(nextBase, base, offset, 8, false, ctx);
              base = nextBase;
              layout = childLayout;
            }
          }
        }
        return false;
      }
      const pa = expr as ts.PropertyAccessExpression;
      if (pa.expression.kind === SyntaxKind.Identifier) {
        const namespaceId = readIntern(identifierText(pa.expression as ts.Identifier), ctx);
        const memberId = readIntern(identifierText(pa.name), ctx);
        const constantId = namespaceId === -1 || memberId === -1
          ? undefined
          : namespaceConstant(namespaceId, memberId, ctx);
        const constantValue = constantId === undefined ? undefined : readNumericConstant(constantId, ctx);
        if (constantValue !== undefined) {
          if (Number.isSafeInteger(constantValue)) movImm(dest, constantValue, ctx);
          else movFloatImm(dest, constantValue, ctx);
          return true;
        }
        const constantReg = constantId === undefined ? undefined : nameValueRegister(constantId, dest, ctx);
        if (constantReg !== undefined) {
          movReg(dest, constantReg, ctx);
          return true;
        }
      }
      const access = objectAccess(pa, ctx);
      if (access) {
        loadElem(dest, access.base, access.offset, 8, false, ctx);
        return true;
      }
      if (pa.expression.kind === SyntaxKind.Identifier) {
        const blob = getBlob(identifierText(pa.expression as ts.Identifier), ctx);
        if (blob !== -1) {
          if (identifierText(pa.name) === "size") { movImm(dest, blobLength(blob, ctx), ctx); return true; }
          if (identifierText(pa.name) === "type") {
            // Accommodated only when a type was given; otherwise a no-op zero.
            const type = blobType(blob, ctx);
            if (type >= 0) dataAddr(dest, type, ctx);
            else movImm(dest, 0, ctx);
            return true;
          }
        }
      }
      if (identifierText(pa.name) === "length") {
        if (pa.expression.kind === SyntaxKind.Identifier) {
          const buf = getBuffer(identifierText(pa.expression as ts.Identifier), ctx);
          if (buf !== -1) { movImm(dest, bufferLength(buf, ctx), ctx); return true; }
        }
        const str = evalString(pa.expression, ctx);
        if (str !== null) { movImm(dest, [...str].length, ctx); return true; }
      }
      return false;
    }

    case SyntaxKind.ElementAccessExpression: {
      if (table) {
        const argvIndex = astArgvIndex(table, index);
        if (argvIndex !== undefined) {
          bunArg(dest, argvIndex, ctx);
          return true;
        }
        const obj = table.firstChildren[index];
        const arg = table.nextSiblings[obj];
        if (table.kinds[obj] === SyntaxKind.Identifier) {
          const name = astText(table, obj);
          const buf = getBuffer(name, ctx);
          if (buf !== -1) {
            const size = bufferSize(buf, ctx);
            const signed = bufferSigned(buf, ctx);
            const reg = nameValueRegister(buf, 8, ctx);
            if (reg !== undefined) {
              if (table.kinds[arg] === SyntaxKind.NumericLiteral) {
                const slot = Number(astText(table, arg));
                loadElem(dest, reg, slot * size, size, signed, ctx);
                return true;
              } else {
                const idx = dest === R_R10 ? R_R11 : R_R10;
                const idxReg = table.kinds[arg] === SyntaxKind.Identifier
                  ? nameValueRegister(readIntern(astText(table, arg), ctx), idx, ctx)
                  : undefined;
                if (idxReg !== undefined) movReg(idx, idxReg, ctx);
                else if (!exprImpl(idx, table, ctx, arg)) return false;
                loadElemIndexed(dest, reg, idx, size, signed, ctx);
                return true;
              }
            }
          }
        }
        return false;
      }
      const ea = expr as ts.ElementAccessExpression;
      const argvIndex = bunArgIndex(expr);
      if (argvIndex !== undefined) {
        bunArg(dest, argvIndex, ctx);
        return true;
      }
      if (ea.expression.kind === SyntaxKind.Identifier) {
        const name = identifierText(ea.expression as ts.Identifier);
        const buf = getBuffer(name, ctx);
        if (buf !== -1) return bufferLoad(dest, name, ea.argumentExpression, buf, ctx);
      }
      const str = evalString(ea.expression, ctx);
      if (str !== null) return stringChar(dest, str, ea.argumentExpression, ctx);
      return false;
    }
  }
  return false;
}

export function expr(dest: number, expr: ts.Expression | AstTable, ctx: CompilerContext, index = -1): boolean {
  const ted = exprImpl(dest, expr, ctx, index);
  if (!ted) {
    if (index >= 0) ctx.warnings.push(`native expression ${syntaxKindName((expr as AstTable).kinds[index])} at byte ${(expr as AstTable).starts[index]} cannot be lowered`);
    else warnUnsupported(expr as ts.Expression, "expression form is not implemented or cannot be lowered", ctx);
  }
  return ted;
}

function evalExpression(dest: number, expression: ts.Expression | AstTable, ctx: CompilerContext, index = -1): boolean {
  return expr(dest, expression, ctx, index);
}

// Resolve the right-hand side of an operator to an operand, materialising a
// computed sub-expression into a scratch register (never `dest` itself).
function resolveRhs(expr: ts.Expression, dest: number, ctx: CompilerContext): Operand | undefined {
  if (expr.kind === SyntaxKind.PrefixUnaryExpression) {
    const ue = expr as ts.PrefixUnaryExpression;
    if (ue.operator === SyntaxKind.MinusToken && ue.operand.kind === SyntaxKind.NumericLiteral)
      return { imm: -Number((ue.operand as ts.NumericLiteral).text) };
  }

  const simple = resolveOperand(expr, ctx);
  if (simple) return simple;

  const scratch = dest === R_RAX ? R_R11 : R_RAX;
  if (expr.kind === SyntaxKind.BinaryExpression || expr.kind === SyntaxKind.ParenthesizedExpression) {
    // `dest` holds the left-hand partial. A div/mod buried in the right-hand
    // side clobbers rax and can spill into the scratch set, so when `dest` is
    // itself a scratch register park it on the stack for the duration.
    const guarded = containsDivMod(expr) && (dest === R_RAX || dest === R_R10 || dest === R_R11);
    if (guarded) pushReg(dest, ctx);
    const ok = evalExpression(scratch, expr, ctx);
    if (guarded) popReg(dest, ctx);
    if (ok) return { reg: scratch };
  }

  return undefined;
}

function applyDivision(dest: number, rhsExpr: ts.Expression, modulo: boolean, ctx: CompilerContext): boolean {
  const simple = resolveOperand(rhsExpr, ctx);
  if (simple && "reg" in simple) {
    divMod(dest, dest, simple.reg, modulo, ctx);
    return true;
  }
  if (simple && "imm" in simple) {
    movImm(dest === R_R10 ? R_R11 : R_R10, simple.imm, ctx);
    divMod(dest, dest, dest === R_R10 ? R_R11 : R_R10, modulo, ctx);
    return true;
  }
  if (!expr(dest === R_R10 ? R_R11 : R_R10, rhsExpr, ctx)) return false;
  divMod(dest, dest, dest === R_R10 ? R_R11 : R_R10, modulo, ctx);
  return true;
}

// Apply `dest = dest <op> rhs` for a binary arithmetic operator.
function applyOp(dest: number, op: BinOp, rhsExpr: ts.Expression, ctx: CompilerContext): boolean {
  if (op === BIN_DIV || op === BIN_MOD)
    return applyDivision(dest, rhsExpr, op === BIN_MOD, ctx);

  const rhs = resolveRhs(rhsExpr, dest, ctx);
  if (!rhs) return false;

  switch (op) {
    case BIN_ADD:
      if ("imm" in rhs) addImm(dest, rhs.imm, ctx); else addReg(dest, rhs.reg, ctx);
      return true;
    case BIN_SUB:
      if ("imm" in rhs) subImm(dest, rhs.imm, ctx); else subReg(dest, rhs.reg, ctx);
      return true;
    case BIN_MUL:
      if ("imm" in rhs) imulImm(dest, rhs.imm, ctx); else imulReg(dest, rhs.reg, ctx);
      return true;
  }
  return false;
}

function tableNameDestination(table: AstTable, left: number, ctx: CompilerContext): number | undefined {
  const location = readNameLocation(readIntern(astText(table, left), ctx), ctx);
  return location ? R_R10 : undefined;
}

function loadTableName(table: AstTable, left: number, destination: number, ctx: CompilerContext): void {
  const location = readNameLocation(readIntern(astText(table, left), ctx), ctx);
  if (location) loadNameLocation(destination, location, ctx.functionFrame ?? undefined, ctx);
}

function storeTableName(table: AstTable, left: number, source: number, ctx: CompilerContext): void {
  const location = readNameLocation(readIntern(astText(table, left), ctx), ctx);
  if (location) storeNameLocation(location, source, ctx.functionFrame ?? undefined, ctx);
}

function applyTableCompound(
  dest: number, operator: string, table: AstTable, right: number, ctx: CompilerContext,
): boolean {
  const op = nativeBinOp(operator.slice(0, -1));
  return op !== undefined && applyNativeOp(dest, op, table, right, ctx);
}

function assignTableIdentifierValue(
  table: AstTable, left: number, right: number, operator: string, ctx: CompilerContext,
): boolean {
  const dest = tableNameDestination(table, left, ctx);
  if (dest === undefined) return false;
  if (operator === "=") {
    if (!expr(dest, table, ctx, right)) return false;
  } else {
    loadTableName(table, left, dest, ctx);
    if (!applyTableCompound(dest, operator, table, right, ctx)) return false;
  }
  storeTableName(table, left, dest, ctx);
  const nameId = readIntern(astText(table, left), ctx);
  ctx.floatVars[nameId] = 0;
  ctx.booleanVars[nameId] = table.kinds[right] === SyntaxKind.TrueKeyword ||
    table.kinds[right] === SyntaxKind.FalseKeyword ? 1 : 0;
  setIntegerVar(ctx, nameId,
    operator === "=" ? nativeIntegerExpression(table, right, ctx) : undefined);
  return true;
}

function assignTableBufferElementValue(
  table: AstTable, arg: number, right: number, reg: number, size: number, ctx: CompilerContext,
): boolean {
  if (table.kinds[arg] === SyntaxKind.NumericLiteral) {
    const offset = Number(astText(table, arg)) * size;
    if (table.kinds[right] === SyntaxKind.NumericLiteral) {
      storeElemImm(reg, offset, Number(astText(table, right)), size, ctx);
      return true;
    }
    pushReg(reg, ctx);
    if (!expr(0, table, ctx, right)) {
      popReg(reg, ctx);
      return false;
    }
    popReg(reg, ctx);
    storeElem(reg, offset, 0, size, ctx);
    return true;
  }

  if (table.kinds[right] === SyntaxKind.NumericLiteral) {
    movImm(R_RAX, Number(astText(table, right)), ctx);
  } else if (!expr(R_RAX, table, ctx, right)) {
    return false;
  }
  pushReg(R_RAX, ctx);
  if (!expr(R_R10, table, ctx, arg)) {
    popReg(R_RAX, ctx);
    return false;
  }
  popReg(R_RAX, ctx);
  storeElemIndexed(reg, R_R10, R_RAX, size, ctx);
  return true;
}

function assignTableBufferSlot(table: AstTable, arg: number, right: number, buf: number, ctx: CompilerContext): boolean {
  const size = bufferSize(buf, ctx);
  return assignTableBufferRegister(table, arg, right, nameValueRegister(buf, 8, ctx), size, ctx);
}

function assignTableBufferRegister(
  table: AstTable, arg: number, right: number, reg: number | undefined, size: number, ctx: CompilerContext,
): boolean {
  return reg !== undefined && assignTableBufferElementValue(table, arg, right, reg, size, ctx);
}

function assignTableBufferElement(table: AstTable, obj: number, arg: number, right: number, ctx: CompilerContext): boolean {
  if (table.kinds[obj] !== SyntaxKind.Identifier) return false;
  return assignTableBufferNamed(table, astText(table, obj), arg, right, ctx);
}

function assignTableBufferNamed(table: AstTable, name: string, arg: number, right: number, ctx: CompilerContext): boolean {
  const buf = getBuffer(name, ctx);
  return buf !== -1 && assignTableBufferSlot(table, arg, right, buf, ctx);
}

function assignTableElement(table: AstTable, left: number, right: number, ctx: CompilerContext): boolean {
  const obj = table.firstChildren[left];
  const arg = table.nextSiblings[obj];
  return assignTableBufferElement(table, obj, arg, right, ctx);
}

function assignTableAssignment(table: AstTable, index: number, ctx: CompilerContext): boolean {
  const left = table.firstChildren[index];
  const right = table.nextSiblings[left];
  if (table.kinds[left] === SyntaxKind.ElementAccessExpression)
    return assignTableElement(table, left, right, ctx);
  if (table.kinds[left] !== SyntaxKind.Identifier) return false;
  return assignTableIdentifierValue(table, left, right, operatorText(table, index), ctx);
}

//  an assignment to an identifier target: `x = e`, `x += e`, ...
export function assignment(be: ts.BinaryExpression | AstTable, ctx: CompilerContext, index = -1): boolean {
  if (index >= 0) return assignTableAssignment(be as AstTable, index, ctx);
  be = be as ts.BinaryExpression;
  if (be.left.kind === SyntaxKind.ElementAccessExpression) {
    const ea = be.left as ts.ElementAccessExpression;
    if (ea.expression.kind !== SyntaxKind.Identifier) return false;
    if (be.operatorToken.kind !== SyntaxKind.EqualsToken) return false;
    const name = identifierText(ea.expression as ts.Identifier);
    const buf = getBuffer(name, ctx);
    return buf !== -1 && bufferStore(name, ea.argumentExpression, be.right, buf, ctx, expr);
  }

  if (be.left.kind === SyntaxKind.PropertyAccessExpression) {
    if (be.operatorToken.kind !== SyntaxKind.EqualsToken) return false;
    const access = objectAccess(be.left, ctx);
    if (!access) return false;
    return storeObjectProperty(access, be.right, ctx, evalExpression, typeofExpression);
  }

  if (be.left.kind !== SyntaxKind.Identifier) return false;
  const nameId = readIntern(identifierText(be.left as ts.Identifier), ctx);
  const dest = assignmentDestination(nameId, ctx);
  if (dest === undefined) return false;

  if (be.operatorToken.kind === SyntaxKind.EqualsToken) {
    if (!expr(dest, be.right, ctx)) return false;
    commitVariableDestination(nameId, dest, ctx);
    ctx.floatVars[nameId] = isFloatExpression(be.right, ctx) ? 1 : 0;
    return true;
  }

  loadVariableDestination(nameId, dest, ctx);
  const plain = compoundOpOf(be.operatorToken.kind);
  if (plain !== undefined && plain !== BIN_MOD &&
      (ctx.floatVars[nameId] === 1 || isFloatExpression(be.right, ctx))) {
    const floatOp = plain === BIN_ADD ? "add" : plain === BIN_SUB ? "sub" : plain === BIN_MUL ? "mul" : "div";
    if (!floatAssignment(dest, floatOp, be.left, be.right, ctx, evaluateFloatExpression)) return false;
    commitVariableDestination(nameId, dest, ctx);
    ctx.floatVars[nameId] = 1;
    return true;
  }
  if (plain === undefined || !applyOp(dest, plain, be.right, ctx)) return false;
  commitVariableDestination(nameId, dest, ctx);
  return true;
}

// Emit register allocation / initialization for a variable declaration list.
function isNativeStringValue(list: AstTable, value: number): boolean {
  while (list.kinds[value] === SyntaxKind.ParenthesizedExpression)
    value = list.firstChildren[value];
  return astArgvIndex(list, value) !== undefined || list.kinds[value] === SyntaxKind.StringLiteral ||
    list.kinds[value] === SyntaxKind.NoSubstitutionTemplateLiteral;
}

function isConditionalRuntimeString(list: AstTable, node: number): boolean {
  if (list.kinds[node] !== SyntaxKind.ConditionalExpression) return false;
  const condition = list.firstChildren[node];
  const whenTrue = list.nextSiblings[condition];
  const whenFalse = list.nextSiblings[whenTrue];
  return whenTrue !== -1 && whenFalse !== -1 &&
    isNativeStringValue(list, whenTrue) && isNativeStringValue(list, whenFalse);
}

function isArgvRuntimeString(list: AstTable, node: number): boolean {
  if (list.kinds[node] === SyntaxKind.ElementAccessExpression)
    return astArgvIndex(list, node) !== undefined;
  return list.kinds[node] === SyntaxKind.BinaryExpression &&
    astArgvIndex(list, list.firstChildren[node]) !== undefined;
}

function isRuntimeStringExpression(list: AstTable, node: number): boolean {
  return isConditionalRuntimeString(list, node) || isArgvRuntimeString(list, node);
}

function arrayElementTotal(list: AstTable, node: number): number {
  const first = list.firstChildren[node];
  return first === -1 ? 0 : arrayElementTail(list, first);
}

function arrayElementTail(list: AstTable, element: number): number {
  return element === -1 ? 0 : 1 + arrayElementTail(list, list.nextSiblings[element]);
}

function declareTableVariables(list: AstTable, ctx: CompilerContext, index: number): void {
    let nameNode = list.firstChildren[list.firstChildren[index]];
    nameNode = list.nextSiblings[nameNode];
    const nameId = writeIntern(astText(list, list.firstChildren[list.firstChildren[index]]), ctx);
    let reg: number | undefined;
    if (nameNode === -1) {
      reg = variableDestination(nameId, ctx);
      if (reg !== undefined) {
        movImm(reg, 0, ctx);
        commitVariableDestination(nameId, reg, ctx);
      }
      return;
    }
    if ((list.flags[index] & AST_FLAG_CONST) !== 0 && (list.flags[index] & AST_FLAG_EXPORTED) === 0 &&
        list.kinds[nameNode] === SyntaxKind.NumericLiteral) {
      const value = Number(astText(list, nameNode));
      const constantIndex = ctx.constantIds.indexOf(nameId);
      if (constantIndex === -1) {
        ctx.constantIds.push(nameId);
        ctx.constantValues.push(value);
      }
      return;
    }
    if (list.kinds[nameNode] === SyntaxKind.ObjectLiteralExpression) {
      reg = variableDestination(nameId, ctx);
      if (reg === undefined) return;
      const layout = materializeObjectLiteral(reg, list, nameNode, ctx, (valueDest, ast, valueIndex, context) =>
        evalExpression(valueDest, ast, context, valueIndex));
      if (layout === undefined) {
        ctx.warnings.push(`native object literal at byte ${list.starts[nameNode]} is not lowered`);
        return;
      }
      commitVariableDestination(nameId, reg, ctx);
      ctx.objectLayouts[nameId] = layout;
      return;
    }
    if (list.kinds[nameNode] === SyntaxKind.StringLiteral) {
      writeU32(ctx.stringVals, nameId, writeIntern(astText(list, nameNode).slice(1, -1), ctx) + 1);
      return;
    }
    if (list.kinds[nameNode] === SyntaxKind.ArrayLiteralExpression) {
      reg = allocArray(astText(list, list.firstChildren[list.firstChildren[index]]), arrayElementTotal(list, nameNode), ctx);
      if (reg === undefined) return;
      let i = 0;
      for (let el = list.firstChildren[nameNode]; el !== -1; el = list.nextSiblings[el], i++) {
        const elKind = list.kinds[el];
        if (elKind === SyntaxKind.NumericLiteral) {
          const val = Number(astText(list, el));
          storeElemImm(reg, i * 8, val, 8, ctx);
        } else if (elKind === SyntaxKind.StringLiteral) {
          const str = astText(list, el).slice(1, -1);
          const off = internBytes(str, ctx);
          dataAddr(0, off, ctx);
          storeElem(reg, i * 8, 0, 8, ctx);
        } else if (elKind === SyntaxKind.Identifier) {
          const elName = astText(list, el);
          const elReg = nameValueRegister(readIntern(elName, ctx), R_RAX, ctx);
          if (elReg !== undefined) storeElem(reg, i * 8, elReg, 8, ctx);
        }
      }
      return;
    }
    if (list.kinds[nameNode] === SyntaxKind.NewExpression) {
      const call = list.firstChildren[nameNode];
      if (call !== -1 && list.kinds[call] === SyntaxKind.CallExpression) {
        const callee = list.firstChildren[call];
        const argument = callee === -1 ? -1 : list.nextSiblings[callee];
        if (callee !== -1 && list.kinds[callee] === SyntaxKind.Identifier && argument !== -1 &&
            list.kinds[argument] === SyntaxKind.NumericLiteral && list.nextSiblings[argument] === -1 &&
            allocTypedArrayByName(astText(list, list.firstChildren[list.firstChildren[index]]), astText(list, callee), Number(astText(list, argument)), ctx))
          return;
      }
    }
    reg = variableDestination(nameId, ctx);
    if (reg === undefined) return;
    setIntegerVar(ctx, nameId, nativeIntegerExpression(list, nameNode, ctx));
    const numericValue = nativeConstantNumber(list, nameNode, ctx);
    ctx.floatVars[nameId] = numericValue !== undefined && Number.isFinite(numericValue) &&
      !Number.isInteger(numericValue) ? 1 : 0;
    ctx.booleanVars[nameId] = list.kinds[nameNode] === SyntaxKind.TrueKeyword ||
      list.kinds[nameNode] === SyntaxKind.FalseKeyword ? 1 : 0;
    if (isRuntimeStringExpression(list, nameNode)) ctx.runtimeStringVars[nameId] = 1;
    if (expr(reg, list, ctx, nameNode)) commitVariableDestination(nameId, reg, ctx);
    if (list.kinds[nameNode] === SyntaxKind.CallExpression) {
      const layout = objectReturnLayout(list, nameNode, ctx);
      if (layout >= 0) ctx.objectLayouts[nameId] = layout;
    }
    return;

}

export function declareVariables(list: any, ctx: CompilerContext, index = -1): void {
  if (index >= 0) {
    declareTableVariables(list as AstTable, ctx, index);
    return;
  }
  for (const decl of list.declarations) {
    if (decl.name.kind !== SyntaxKind.Identifier) {
      warnUnsupported(decl, "destructured variable declarations are not supported", ctx);
      continue;
    }
    const name = identifierText(decl.name as ts.Identifier);
    if (!decl.initializer) {
      warnUnsupported(decl, `uninitialized variable \"${name}\" is not implemented`, ctx);
      continue;
    }

    // String variable or string concatenation
    const strVal = evalString(decl.initializer, ctx);
    if (strVal !== null) {
      writeU32(ctx.stringVals, writeIntern(name, ctx), writeIntern(strVal, ctx) + 1);
      continue;
    }

    // `new Uint8Array(n)` and friends: allocate the backing bytes.
    if (decl.initializer.kind === SyntaxKind.NewExpression) {
      const ne = decl.initializer as ts.NewExpression;
      if (allocBlob(name, ne, ctx)) continue;
      if (allocTypedArray(name, ne, ctx)) continue;
    }

    if (decl.initializer.kind === SyntaxKind.ArrayLiteralExpression) {
      const elements = (decl.initializer as ts.ArrayLiteralExpression).elements;
      if (elements.some((element) => element.kind === SyntaxKind.OmittedExpression)) {
        warnUnsupported(decl.initializer, "array holes are not supported", ctx);
        continue;
      }
      initializeArray(name, elements, ctx, expr);
      continue;
    }

    if (decl.initializer.kind === SyntaxKind.ObjectLiteralExpression) {
      const assignments = objectAssignments(decl.initializer as ts.ObjectLiteralExpression);
      if (!assignments) {
        warnUnsupported(decl.initializer, "object methods, spreads, and non-identifier keys are not supported", ctx);
        continue;
      }
      const allocated = allocateObject(name, assignments, ctx);
      if (allocated) initializeObject(allocated.base, allocated.layout, assignments, ctx, expr, typeofExpression);
      continue;
    }

    const nameId = writeIntern(name, ctx);
    const reg = variableDestination(nameId, ctx);
    if (reg === undefined) continue;
    if (isFloatExpression(decl.initializer, ctx)) ctx.floatVars[nameId] = 1;


    const runtimeBasename = decl.initializer.kind === SyntaxKind.CallExpression &&
      (decl.initializer as ts.CallExpression).expression.kind === SyntaxKind.PropertyAccessExpression &&
      identifierText(((decl.initializer as ts.CallExpression).expression as ts.PropertyAccessExpression).name) === "basename" &&
      ((decl.initializer as ts.CallExpression).expression as ts.PropertyAccessExpression).expression.kind === SyntaxKind.Identifier &&
      identifierText(((decl.initializer as ts.CallExpression).expression as ts.PropertyAccessExpression).expression as ts.Identifier) === "path" &&
      (decl.initializer as ts.CallExpression).arguments.length === 1 &&
      bunArgIndex((decl.initializer as ts.CallExpression).arguments[0]) !== undefined;
    if (runtimeBasename || bunArgIndex(decl.initializer) !== undefined ||
        decl.initializer.kind === SyntaxKind.BinaryExpression &&
        (decl.initializer as ts.BinaryExpression).operatorToken.kind === SyntaxKind.QuestionQuestionToken &&
        bunArgIndex((decl.initializer as ts.BinaryExpression).left) !== undefined)
      ctx.runtimeStringVars[nameId] = 1;

    if (decl.initializer.kind === SyntaxKind.CallExpression) {
      const result = lowerCall(decl.initializer as ts.CallExpression, ctx, expr);
      if (result === undefined) continue;
      if (result !== reg) movReg(reg, result, ctx);
    } else if (!expr(reg, decl.initializer, ctx)) continue;
    commitVariableDestination(nameId, reg, ctx);
  }
}

function updateNameByOne(nameId: number, increment: boolean, ctx: CompilerContext): boolean {
  const location = readNameLocation(nameId, ctx);
  if (!location) return false;
  const reg = location.kind === "global" && location.register !== undefined ? location.register : R_R10;
  if (location.kind === "global" && location.register !== undefined) {
    // The cached global register already contains the current value.
  } else loadNameLocation(reg, location, ctx.functionFrame ?? undefined, ctx);
  if (increment) addImm(reg, 1, ctx);
  else subImm(reg, 1, ctx);
  storeNameLocation(location, reg, ctx.functionFrame ?? undefined, ctx);
  return true;
}

function updateObjectPropertyByOne(expression: ts.Expression, increment: boolean, ctx: CompilerContext): boolean {
  const access = objectAccess(expression, ctx);
  if (!access) return false;
  loadElem(R_R10, access.base, access.offset, 8, false, ctx);
  if (increment) addImm(R_R10, 1, ctx);
  else subImm(R_R10, 1, ctx);
  storeElem(access.base, access.offset, R_R10, 8, ctx);
  return true;
}

function updateTableObjectPropertyByOne(table: AstTable, index: number, increment: boolean, ctx: CompilerContext): boolean {
  const properties: string[] = [];
  let current = index;
  while (table.kinds[current] === SyntaxKind.PropertyAccessExpression) {
    const receiver = table.firstChildren[current];
    const property = receiver === -1 ? -1 : table.nextSiblings[receiver];
    if (receiver === -1 || property === -1) return false;
    properties.unshift(astText(table, property));
    current = receiver;
  }
  if (properties.length === 0 || table.kinds[current] !== SyntaxKind.Identifier) return false;
  const rootId = readIntern(astText(table, current), ctx);
  let layout = rootId < 0 ? -1 : (ctx.objectLayouts[rootId] ?? -1);
  let base = rootId < 0 ? undefined : nameValueRegister(rootId, 8, ctx);
  if (layout < 0 || base === undefined) return false;
  for (let i = 0; i < properties.length; i++) {
    const slot = objectPropertySlot(layout, properties[i], ctx);
    if (slot < 0) return false;
    const offset = (slot - ctx.objectPropStarts[layout]) * 8;
    if (i === properties.length - 1) {
      loadElem(R_RAX, base, offset, 8, false, ctx);
      if (increment) addImm(R_RAX, 1, ctx);
      else subImm(R_RAX, 1, ctx);
      storeElem(base, offset, R_RAX, 8, ctx);
      return true;
    }
    const childLayout = ctx.objectPropObjectIds[slot];
    if (ctx.objectPropValueTypes[slot] !== PROP_OBJECT || childLayout === undefined || childLayout < 0)
      return false;
    const nextBase = base === R_R10 ? R_R11 : R_R10;
    loadElem(nextBase, base, offset, 8, false, ctx);
    base = nextBase;
    layout = childLayout;
  }
  return false;
}

//  an increment step: i++, ++i, i--, --i, i += n, i = i + n, ...
export function step(expr: any, ctx: CompilerContext, index = -1): void {
  if (index >= 0) {
    if (expr.kinds[index] === SyntaxKind.PostfixUnaryExpression ||
        expr.kinds[index] === SyntaxKind.PrefixUnaryExpression) {
      const operand = expr.firstChildren[index];
      const operator = operatorText(expr, index);
      if (expr.kinds[operand] !== SyntaxKind.Identifier ||
          (operator !== "++" && operator !== "--") ||
          !updateNameByOne(readIntern(astText(expr, operand), ctx), operator === "++", ctx)) {
        ctx.warnings.push(`native loop increment at byte ${expr.starts[index]} is not lowered`);
        return;
      }
      return;
    }
    if (expr.kinds[index] === SyntaxKind.BinaryExpression) {
      if (!assignment(expr, ctx, index))
        ctx.warnings.push(`native loop assignment at byte ${expr.starts[index]} is not lowered`);
      return;
    }
    ctx.warnings.push(`native loop step at byte ${expr.starts[index]} is not lowered`);
    return;
  }
  expr = expr as ts.Expression;
  switch (expr.kind) {
    case SyntaxKind.PostfixUnaryExpression:
    case SyntaxKind.PrefixUnaryExpression: {
      const ue = expr as ts.PrefixUnaryExpression | ts.PostfixUnaryExpression;
      if (ue.operator !== SyntaxKind.PlusPlusToken && ue.operator !== SyntaxKind.MinusMinusToken) {
        warnUnsupported(expr, "this increment/decrement form is not supported", ctx);
        return;
      }
      const increment = ue.operator === SyntaxKind.PlusPlusToken;
      const updated = ue.operand.kind === SyntaxKind.Identifier
        ? updateNameByOne(readIntern(identifierText(ue.operand as ts.Identifier), ctx), increment, ctx)
        : updateObjectPropertyByOne(ue.operand, increment, ctx);
      if (!updated) {
        warnUnsupported(expr, "increment/decrement target is not a registered variable", ctx);
        return;
      }
      return;
    }

    case SyntaxKind.BinaryExpression:
      if (!assignment(expr as ts.BinaryExpression, ctx))
        warnUnsupported(expr, "loop increment assignment is not supported", ctx);
      return;
    default:
      warnUnsupported(expr, "loop increment form is not supported", ctx);
  }
}

export function evalCall(callExpr: ts.CallExpression, ctx: CompilerContext): number | undefined {
  return lowerCall(callExpr, ctx, expr);
}

export function resolveConditionAst(conditionExpr: ts.Expression | AstTable, ctx: CompilerContext, index = -1) {
  return resolveConditionImpl(conditionExpr, ctx, index);
}

export { resolveConditionAst as resolveCondition };
