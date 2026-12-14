import type * as ts from "typescript";
import { SyntaxKind, syntaxKindName } from "../parser/syntax";
import { identifierText } from "../parser/typescript";
import { CompilerContext, namespaceConstant, namespaceFunction } from "./context";
import { readIntern, readUtf8, writeIntern } from "../name";
import { writeU32 } from "./args";
import {
  Operand, cmpJccFalse, addImm, addReg, cmp, divMod, imulImm,
  imulReg, jccFalse, jmp, loadByte, loadElem, loadElemIndexed,
  movImm, movReg, neg, popReg, pushReg,
  movFloatImm, floatNeg, cvtsi2sd, floatBinary, movQRegFromXmm, movQXmmFromReg, storeElem, storeElemImm,
  subImm, subReg, patchJump,
} from "./control-flow";
import type { BinOp, CmpOp } from "./ops";
import { BIN_ADD, BIN_SUB, BIN_MUL, BIN_DIV, BIN_MOD, CMP_EQ, CMP_NE, CMP_LT, CMP_LE, CMP_GT, CMP_GE, binOpOf, cmpOpOf, compoundOpOf, swapCmp } from "./ops";
import {
  allocArray, allocBlob, allocTypedArray, allocTypedArrayByName, blobCall, dataAddr, stringAddr,
  evalString, getBlob, getBuffer, blobLength, blobType, bufferLength, bufferSize, bufferSigned, numericLiteral, internBytes,
  objectPropertySlot, PROP_OBJECT,
} from "./tables";
import { funcIndex } from "./functions";
import { readNameId, writeNameId } from "../name";
import { warnUnsupported } from "../diagnostic";
import { isFloatExpression } from "./arith";
import { objectAccess, objectAssignments, initializeObject, allocateObject, storeObjectProperty } from "./object";
import { initializeArray, bufferLoad, bufferStore } from "./array";
import { emitStringChar } from "./string";
import { materializeObjectLiteral } from "./object-literal";
import { AstTable, nodeLength, operatorText } from "../parser/ast";

// Scratch registers used to materialise intermediate results. Variables live
// in r12+, so rax/r10/r11 are free for temporaries (r11 doubles as a nested
// right-hand-side slot, r10 holds a divisor for the implicit-division form).
export const R_RAX = 0;
const R_R10 = 10;
const R_R11 = 11;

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

import { bunArgIndex, containsDivMod, bunArg, nativeCall, nativeUserCall, evalCall as lowerCall } from "./calls";
import { nativeTypeof, typeofExpression } from "./calls";
import { resolveCondition as resolveConditionImpl, resolveOperand } from "./conditions";

// Float lowering stays in this module so it can call the expression
// evaluator directly. Passing evaluator functions through the compiler's
// generated code would require first-class function values.
function evalFloatValue(expression: ts.Expression, ctx: CompilerContext): boolean {
  if (expression.kind === SyntaxKind.ParenthesizedExpression)
    return evalFloatValue((expression as ts.ParenthesizedExpression).expression, ctx);
  if (expression.kind === SyntaxKind.NumericLiteral) {
    movFloatImm(R_RAX, Number((expression as ts.NumericLiteral).text), ctx);
    return true;
  }
  if (expression.kind === SyntaxKind.Identifier) {
    const name = identifierText(expression as ts.Identifier);
    if (name === "NaN") { movFloatImm(R_RAX, Number.NaN, ctx); return true; }
    if (name === "Infinity") { movFloatImm(R_RAX, Number.POSITIVE_INFINITY, ctx); return true; }
    const nameId = readIntern(name, ctx);
    const reg = readNameId(nameId, ctx);
    if (reg === undefined) return false;
    if (ctx.floatVars[nameId] === 1) movReg(R_RAX, reg, ctx);
    else {
      cvtsi2sd(0, reg, ctx);
      movQRegFromXmm(R_RAX, 0, ctx);
    }
    return true;
  }
  if (expression.kind === SyntaxKind.PrefixUnaryExpression) {
    const unary = expression as ts.PrefixUnaryExpression;
    if (unary.operator !== SyntaxKind.MinusToken || !evalFloatValue(unary.operand, ctx)) return false;
    floatNeg(R_RAX, ctx);
    return true;
  }
  if (expression.kind === SyntaxKind.BinaryExpression) {
    const binary = expression as ts.BinaryExpression;
    const op = binary.operatorToken.kind;
    const floatOp = op === SyntaxKind.PlusToken ? "add" :
      op === SyntaxKind.MinusToken ? "sub" :
      op === SyntaxKind.AsteriskToken ? "mul" :
      op === SyntaxKind.SlashToken ? "div" : undefined;
    if (!floatOp || !evalFloatValue(binary.left, ctx)) return false;
    pushReg(R_RAX, ctx);
    if (!evalFloatValue(binary.right, ctx)) { popReg(R_RAX, ctx); return false; }
    movQXmmFromReg(1, R_RAX, ctx);
    popReg(R_R10, ctx);
    movReg(R_RAX, R_R10, ctx);
    movQXmmFromReg(0, R_RAX, ctx);
    floatBinary(floatOp, 0, 1, ctx);
    movQRegFromXmm(R_RAX, 0, ctx);
    return true;
  }
  // Calls and other forms are not implicitly converted here. They need
  // explicit call lowering rather than a function-valued evaluator callback.
  return false;
}

function evalFloatAssignment(
  dest: number,
  op: "add" | "sub" | "mul" | "div",
  left: ts.Expression,
  right: ts.Expression,
  ctx: CompilerContext,
): boolean {
  if (!evalFloatValue(left, ctx)) return false;
  pushReg(R_RAX, ctx);
  if (!evalFloatValue(right, ctx)) { popReg(R_RAX, ctx); return false; }
  movQXmmFromReg(1, R_RAX, ctx);
  popReg(R_R10, ctx);
  movReg(R_RAX, R_R10, ctx);
  movQXmmFromReg(0, R_RAX, ctx);
  floatBinary(op, 0, 1, ctx);
  movQRegFromXmm(dest, 0, ctx);
  return true;
}

// Evaluate `expr` and leave its value in register `dest`.
function astText(table: AstTable, index: number): string {
  return readUtf8(table.source, table.starts[index], nodeLength(table, index));
}

function objectReturnLayout(table: AstTable, call: number, ctx: CompilerContext): number {
  const callee = table.firstChildren[call];
  if (callee === -1) return -1;
  let fi = -1;
  if (table.kinds[callee] === SyntaxKind.Identifier) {
    fi = funcIndex(astText(table, callee), ctx);
  } else if (table.kinds[callee] === SyntaxKind.PropertyAccessExpression) {
    const receiver = table.firstChildren[callee];
    const member = receiver === -1 ? -1 : table.nextSiblings[receiver];
    if (receiver !== -1 && member !== -1 && table.kinds[receiver] === SyntaxKind.Identifier) {
      const namespaceId = readIntern(astText(table, receiver), ctx);
      const memberId = readIntern(astText(table, member), ctx);
      if (namespaceId >= 0 && memberId >= 0)
        fi = namespaceFunction(namespaceId, memberId, ctx) ?? funcIndex(astText(table, member), ctx);
    }
  }
  if (fi < 0) return -1;
  const known = ctx.funcReturnLayouts[fi] ?? -1;
  if (known >= 0) return known;
  const paramIndex = ctx.funcReturnParamIndices[fi] ?? -1;
  if (paramIndex < 0) return -1;
  let argument = table.nextSiblings[callee];
  for (let i = 0; i < paramIndex && argument !== -1; i++) argument = table.nextSiblings[argument];
  if (argument === -1 || table.kinds[argument] !== SyntaxKind.Identifier) return -1;
  const nameId = readIntern(astText(table, argument), ctx);
  return nameId < 0 ? -1 : (ctx.objectLayouts[nameId] ?? -1);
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

function nativeConstantNumber(table: AstTable, index: number): number | undefined {
  const kind = table.kinds[index];
  if (kind === SyntaxKind.NumericLiteral)
    return Number(astText(table, index).replace(/_/g, ""));
  if (kind === SyntaxKind.StringLiteral || kind === SyntaxKind.NoSubstitutionTemplateLiteral ||
      kind === SyntaxKind.TrueKeyword || kind === SyntaxKind.FalseKeyword || kind === SyntaxKind.NullKeyword)
    return Number.NaN;
  if (kind === SyntaxKind.Identifier) {
    const name = astText(table, index);
    if (name === "undefined" || name === "NaN") return Number.NaN;
    if (name === "Infinity") return Number.POSITIVE_INFINITY;
    return undefined;
  }
  if (kind === SyntaxKind.ParenthesizedExpression)
    return nativeConstantNumber(table, table.firstChildren[index]);
  if (kind === SyntaxKind.PrefixUnaryExpression) {
    const operator = operatorText(table, index);
    const value = nativeConstantNumber(table, table.firstChildren[index]);
    if (value === undefined) return undefined;
    if (operator === "+") return value;
    if (operator === "-") return -value;
    return undefined;
  }
  if (kind === SyntaxKind.BinaryExpression) {
    const left = table.firstChildren[index];
    const right = table.nextSiblings[left];
    const leftValue = nativeConstantNumber(table, left);
    const rightValue = nativeConstantNumber(table, right);
    if (leftValue === undefined || rightValue === undefined) return undefined;
    const operator = operatorText(table, index);
    if (operator === "+") return leftValue + rightValue;
    if (operator === "-") return leftValue - rightValue;
    if (operator === "*") return leftValue * rightValue;
    if (operator === "/") return leftValue / rightValue;
    if (operator === "%") return leftValue % rightValue;
  }
  return undefined;
}

function setIntegerVar(ctx: CompilerContext, nameId: number, isInteger: boolean): void {
  if (nameId >= ctx.integerVars.length) {
    const next = new Uint8Array(Math.max(nameId + 1, Math.max(16, ctx.integerVars.length * 2)));
    next.set(ctx.integerVars);
    ctx.integerVars = next;
  }
  ctx.integerVars[nameId] = isInteger ? 1 : 0;
}

function nativeIntegerExpression(table: AstTable, index: number, ctx: CompilerContext): boolean {
  const constant = nativeConstantNumber(table, index);
  if (constant !== undefined) return Number.isSafeInteger(constant);
  const kind = table.kinds[index];
  if (kind === SyntaxKind.Identifier) {
    const id = readIntern(astText(table, index), ctx);
    return id >= 0 && ctx.integerVars[id] === 1;
  }
  if (kind === SyntaxKind.ParenthesizedExpression)
    return nativeIntegerExpression(table, table.firstChildren[index], ctx);
  if (kind === SyntaxKind.PrefixUnaryExpression) {
    const operator = operatorText(table, index);
    return (operator === "+" || operator === "-") &&
      nativeIntegerExpression(table, table.firstChildren[index], ctx);
  }
  if (kind === SyntaxKind.BinaryExpression) {
    const left = table.firstChildren[index];
    const right = table.nextSiblings[left];
    const operator = operatorText(table, index);
    return (operator === "+" || operator === "-" || operator === "*" || operator === "%") &&
      nativeIntegerExpression(table, left, ctx) && nativeIntegerExpression(table, right, ctx);
  }
  if (kind === SyntaxKind.PropertyAccessExpression) {
    const receiver = table.firstChildren[index];
    const property = receiver === -1 ? -1 : table.nextSiblings[receiver];
    // A property named length is numeric; expression lowering still decides
    // whether the particular receiver can be read.
    return property !== -1 && astText(table, property) === "length";
  }
  return false;
}

function lowerNativeIsSafeInteger(dest: number, table: AstTable, index: number, ctx: CompilerContext): boolean {
  const callee = table.firstChildren[index];
  if (callee === -1 || table.kinds[callee] !== SyntaxKind.PropertyAccessExpression) return false;
  const receiver = table.firstChildren[callee];
  const property = table.nextSiblings[receiver];
  if (receiver === -1 || property === -1 || table.kinds[receiver] !== SyntaxKind.Identifier ||
      astText(table, receiver) !== "Number" || astText(table, property) !== "isSafeInteger") return false;

  const argument = table.nextSiblings[callee];
  const value = argument === -1 ? Number.NaN : nativeConstantNumber(table, argument);
  if (value !== undefined) {
    movImm(dest, Number.isSafeInteger(value) ? 1 : 0, ctx);
    return true;
  }
  if (argument === -1 || !nativeIntegerExpression(table, argument, ctx) ||
      !evalExpression(dest, table, ctx, argument)) return false;

  const scratch = dest === R_R10 ? R_R11 : R_R10;
  movImm(scratch, Number.MAX_SAFE_INTEGER, ctx);
  cmp({ reg: dest }, { reg: scratch }, ctx);
  const tooHigh = jccFalse(cmpJccFalse(CMP_LE), ctx);
  movImm(scratch, Number.MIN_SAFE_INTEGER, ctx);
  cmp({ reg: dest }, { reg: scratch }, ctx);
  const tooLow = jccFalse(cmpJccFalse(CMP_GE), ctx);
  movImm(dest, 1, ctx);
  const done = jmp(ctx);
  const invalid = ctx.instructs.length;
  patchJump(tooHigh, invalid, ctx);
  patchJump(tooLow, invalid, ctx);
  movImm(dest, 0, ctx);
  patchJump(done, ctx.instructs.length, ctx);
  return true;
}

function applyNativeOp(dest: number, op: BinOp, table: AstTable, right: number, ctx: CompilerContext): boolean {
  let value: Operand | undefined;
  if (table.kinds[right] === SyntaxKind.NumericLiteral) {
    const number = Number(astText(table, right).replace(/_/g, ""));
    if (Number.isSafeInteger(number)) value = { imm: number };
  } else if (table.kinds[right] === SyntaxKind.Identifier) {
    const reg = readNameId(readIntern(astText(table, right), ctx), ctx);
    if (reg !== undefined) value = { reg };
  }

  if (op === BIN_DIV || op === BIN_MOD) {
    const scratch = dest === R_R10 ? R_R11 : R_R10;
    let divisor: number;
    if (value && "reg" in value) divisor = value.reg;
    else if (value && "imm" in value) {
      movImm(scratch, value.imm, ctx);
      divisor = scratch;
    } else {
      if (!evalExpression(scratch, table, ctx, right)) return false;
      divisor = scratch;
    }
    if (divisor === R_RAX || divisor === 2) {
      movReg(scratch, divisor, ctx);
      divisor = scratch;
    }
    divMod(dest, dest, divisor, op === BIN_MOD, ctx);
    return true;
  }

  let rhs: Operand;
  if (value && "reg" in value) rhs = value;
  else if (value && "imm" in value && value.imm >= -0x80000000 && value.imm <= 0x7fffffff) rhs = value;
  else {
    const scratch = dest === R_R10 ? R_R11 : R_R10;
    const guarded = nativeNeedsRaxSave(table, right) && (dest === R_RAX || dest === R_R10 || dest === R_R11);
    if (guarded) pushReg(dest, ctx);
    const ok = value && "imm" in value
      ? (movImm(scratch, value.imm, ctx), true)
      : evalExpression(scratch, table, ctx, right);
    if (guarded) popReg(dest, ctx);
    if (!ok) return false;
    rhs = { reg: scratch };
  }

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

function astArgvIndex(table: AstTable, index: number): number | undefined {
  if (table.kinds[index] !== SyntaxKind.ElementAccessExpression) return undefined;
  const base = table.firstChildren[index];
  const argument = table.nextSiblings[base];
  if (table.kinds[base] !== SyntaxKind.PropertyAccessExpression || table.kinds[argument] !== SyntaxKind.NumericLiteral)
    return undefined;
  const object = table.firstChildren[base];
  const property = table.nextSiblings[object];
  if (astText(table, object) !== "Bun" || astText(table, property) !== "argv") return undefined;
  const value = Number(astText(table, argument));
  return Number.isSafeInteger(value) && value >= 2 ? value : undefined;
}

function emitArgvStringEquals(dest: number, table: AstTable, argvIndex: number, literalIndex: number, ctx: CompilerContext): boolean {
  if (dest === R_R10 || dest === R_R11) return false;
  const literal = astText(table, literalIndex);
  if (table.kinds[literalIndex] !== SyntaxKind.StringLiteral || literal.length < 2 ||
      literal[0] !== '"' && literal[0] !== "'" || literal[literal.length - 1] !== literal[0]) return false;
  const value = literal.slice(1, -1);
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
  movImm(dest, 1, ctx);
  const done = jmp(ctx);
  for (const mismatch of mismatches) patchJump(mismatch, ctx.instructs.length, ctx);
  movImm(dest, 0, ctx);
  patchJump(done, ctx.instructs.length, ctx);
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
        const isMinus = operatorText(table, index) === "-";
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
      const reg = readNameId(readIntern(name, ctx), ctx);
      if (reg === undefined) return false;
      if (reg !== dest) movReg(dest, reg, ctx);
      return true;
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
            return emitArgvStringEquals(dest, table, leftArgv, right, ctx);
          if (rightArgv !== undefined && table.kinds[left] === SyntaxKind.StringLiteral)
            return emitArgvStringEquals(dest, table, rightArgv, left, ctx);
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
        if (!evalFloatValue(be, ctx)) return false;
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
        const condition = resolveCondition(table, ctx, conditionIndex);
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
      const condition = resolveCondition(conditional.condition, ctx);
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
          const member = astText(table, prop);
          const memberId = readIntern(member, ctx);
          const constantId = namespaceId === -1 || memberId === -1
            ? undefined
            : namespaceConstant(namespaceId, memberId, ctx);
          const constantReg = constantId === undefined ? undefined : readNameId(constantId, ctx);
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
            base = rootId < 0 ? undefined : readNameId(rootId, ctx);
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
        const constantReg = constantId === undefined ? undefined : readNameId(constantId, ctx);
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
            const reg = readNameId(buf, ctx);
            if (reg !== undefined) {
              if (table.kinds[arg] === SyntaxKind.NumericLiteral) {
                const slot = Number(astText(table, arg));
                loadElem(dest, reg, slot * size, size, signed, ctx);
                return true;
              } else if (table.kinds[arg] === SyntaxKind.Identifier) {
                const idxReg = readNameId(readIntern(astText(table, arg), ctx), ctx);
                if (idxReg !== undefined) {
                  const idx = dest === 10 ? 11 : 10;
                  movReg(idx, idxReg, ctx);
                  loadElemIndexed(dest, reg, idx, size, signed, ctx);
                  return true;
                }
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

// Apply `dest = dest <op> rhs` for a binary arithmetic operator.
function applyOp(dest: number, op: BinOp, rhsExpr: ts.Expression, ctx: CompilerContext): boolean {
  // Division/modulo need the divisor in a register (not an immediate).
  if (op === BIN_DIV || op === BIN_MOD) {
    let divisor: number;
    const simple = resolveOperand(rhsExpr, ctx);
    if (simple && "reg" in simple) divisor = simple.reg;
    else if (simple && "imm" in simple) { movImm(R_R10, simple.imm, ctx); divisor = R_R10; }
    else if (expr(R_R10, rhsExpr, ctx)) divisor = R_R10;
    else return false;

    divMod(dest, dest, divisor, op === BIN_MOD, ctx);
    return true;
  }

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

//  an assignment to an identifier target: `x = e`, `x += e`, ...
export function assignment(be: ts.BinaryExpression | AstTable, ctx: CompilerContext, index = -1): boolean {
  if (index >= 0) {
    const table = be as AstTable;
    const left = table.firstChildren[index];
    const right = table.nextSiblings[left];
    if (table.kinds[left] === SyntaxKind.ElementAccessExpression) {
      const obj = table.firstChildren[left];
      const arg = table.nextSiblings[obj];
      if (table.kinds[obj] === SyntaxKind.Identifier) {
        const name = astText(table, obj);
        const buf = getBuffer(name, ctx);
        if (buf !== -1) {
          const size = bufferSize(buf, ctx);
          const reg = readNameId(buf, ctx);
          if (reg !== undefined) {
            if (table.kinds[arg] === SyntaxKind.NumericLiteral) {
              const slot = Number(astText(table, arg));
              if (table.kinds[right] === SyntaxKind.NumericLiteral) {
                const val = Number(astText(table, right));
                storeElemImm(reg, slot * size, val, size, ctx);
                return true;
              } else if (expr(0, table, ctx, right)) {
                storeElem(reg, slot * size, 0, size, ctx);
                return true;
              }
            }
          }
        }
      }
      return false;
    }
    if (table.kinds[left] !== SyntaxKind.Identifier ||
        operatorText(table, index) !== "=") return false;
    const nameId = readIntern(astText(table, left), ctx);
    const dest = nameId === -1 ? undefined : readNameId(nameId, ctx);
    if (dest === undefined || !expr(dest, table, ctx, right)) return false;
    ctx.floatVars[nameId] = 0;
    setIntegerVar(ctx, nameId, nativeIntegerExpression(table, right, ctx));
    return true;
  }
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
    return storeObjectProperty(access, be.right, ctx, expr, typeofExpression);
  }

  if (be.left.kind !== SyntaxKind.Identifier) return false;
  const dest = readNameId(readIntern(identifierText(be.left as ts.Identifier), ctx), ctx);
  if (dest === undefined) return false;

  const op = be.operatorToken.kind;
  if (op === SyntaxKind.EqualsToken) {
    if (!expr(dest, be.right, ctx)) return false;
    ctx.floatVars[readIntern(identifierText(be.left as ts.Identifier), ctx)] = isFloatExpression(be.right, ctx) ? 1 : 0;
    return true;
  }

  const plain = compoundOpOf(op);
  if (plain !== undefined && plain !== BIN_MOD &&
      (ctx.floatVars[readIntern(identifierText(be.left as ts.Identifier), ctx)] === 1 || isFloatExpression(be.right, ctx))) {
    const floatOp = plain === BIN_ADD ? "add" : plain === BIN_SUB ? "sub" : plain === BIN_MUL ? "mul" : "div";
    if (!evalFloatAssignment(dest, floatOp, be.left, be.right, ctx)) return false;
    ctx.floatVars[readIntern(identifierText(be.left as ts.Identifier), ctx)] = 1;
    return true;
  }
  return plain !== undefined ? applyOp(dest, plain, be.right, ctx) : false;
}


// Emit register allocation / initialization for a variable declaration list.
export function declareVariables(list: ts.VariableDeclarationList | AstTable, ctx: CompilerContext, index = -1): void {
  const table = index >= 0 ? list as AstTable : undefined;
  if (table) {
    const decl = table.firstChildren[index];
    const nameNode = table.firstChildren[decl];
    const initializer = table.nextSiblings[nameNode];
    const name = astText(table, nameNode);
    if (initializer === -1) {
      ctx.warnings.push(`native uninitialized variable ${name} at byte ${table.starts[decl]} is not lowered`);
      return;
    }
    const nameId = writeIntern(name, ctx);
    const kind = table.kinds[initializer];
    if (kind === SyntaxKind.ObjectLiteralExpression) {
      const reg = writeNameId(nameId, ctx);
      if (reg === undefined) return;
      const layout = materializeObjectLiteral(reg, table, initializer, ctx, (valueDest, ast, valueIndex, context) =>
        evalExpression(valueDest, ast, context, valueIndex));
      if (layout === undefined) {
        ctx.warnings.push(`native object literal at byte ${table.starts[initializer]} is not lowered`);
        return;
      }
      ctx.objectLayouts[nameId] = layout;
      return;
    }
    if (kind === SyntaxKind.StringLiteral) {
      writeU32(ctx.stringVals, nameId, writeIntern(astText(table, initializer).slice(1, -1), ctx) + 1);
      return;
    }
    if (kind === SyntaxKind.ArrayLiteralExpression) {
      let count = 0;
      for (let el = table.firstChildren[initializer]; el !== -1; el = table.nextSiblings[el]) count++;
      const reg = allocArray(name, count, ctx);
      if (reg === undefined) return;
      let i = 0;
      for (let el = table.firstChildren[initializer]; el !== -1; el = table.nextSiblings[el], i++) {
        const elKind = table.kinds[el];
        if (elKind === SyntaxKind.NumericLiteral) {
          const val = Number(astText(table, el));
          storeElemImm(reg, i * 8, val, 8, ctx);
        } else if (elKind === SyntaxKind.StringLiteral) {
          const str = astText(table, el).slice(1, -1);
          const off = internBytes(str, ctx);
          dataAddr(0, off, ctx);
          storeElem(reg, i * 8, 0, 8, ctx);
        } else if (elKind === SyntaxKind.Identifier) {
          const elName = astText(table, el);
          const elReg = readNameId(readIntern(elName, ctx), ctx);
          if (elReg !== undefined) storeElem(reg, i * 8, elReg, 8, ctx);
        }
      }
      return;
    }
    if (kind === SyntaxKind.NewExpression) {
      const call = table.firstChildren[initializer];
      if (call !== -1 && table.kinds[call] === SyntaxKind.CallExpression) {
        const callee = table.firstChildren[call];
        const argument = callee === -1 ? -1 : table.nextSiblings[callee];
        if (callee !== -1 && table.kinds[callee] === SyntaxKind.Identifier && argument !== -1 &&
            table.kinds[argument] === SyntaxKind.NumericLiteral && table.nextSiblings[argument] === -1 &&
            allocTypedArrayByName(name, astText(table, callee), Number(astText(table, argument)), ctx))
          return;
      }
    }
    const reg = writeNameId(nameId, ctx);
    if (reg === undefined) return;
    setIntegerVar(ctx, nameId, nativeIntegerExpression(table, initializer, ctx));
    let nativeConditionalString = false;
    if (kind === SyntaxKind.ConditionalExpression) {
      const condition = table.firstChildren[initializer];
      const whenTrue = table.nextSiblings[condition];
      const whenFalse = table.nextSiblings[whenTrue];
      const isNativeString = (value: number): boolean => {
        while (table.kinds[value] === SyntaxKind.ParenthesizedExpression)
          value = table.firstChildren[value];
        return astArgvIndex(table, value) !== undefined || table.kinds[value] === SyntaxKind.StringLiteral ||
          table.kinds[value] === SyntaxKind.NoSubstitutionTemplateLiteral;
      };
      nativeConditionalString = whenTrue !== -1 && whenFalse !== -1 &&
        isNativeString(whenTrue) && isNativeString(whenFalse);
    }
    if (nativeConditionalString || kind === SyntaxKind.BinaryExpression &&
        astArgvIndex(table, table.firstChildren[initializer]) !== undefined)
      ctx.runtimeStringVars[nameId] = 1;
    expr(reg, table, ctx, initializer);
    if (kind === SyntaxKind.CallExpression) {
      const callee = table.firstChildren[initializer];
      const layout = objectReturnLayout(table, initializer, ctx);
      if (layout >= 0) ctx.objectLayouts[nameId] = layout;
    }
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
    const reg = writeNameId(nameId, ctx);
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
      if (result !== undefined && result !== reg) movReg(reg, result, ctx);
      if (table && table.kinds[initializer] === SyntaxKind.CallExpression) {
        const callee = table.firstChildren[initializer];
        if (callee !== -1 && table.kinds[callee] === SyntaxKind.Identifier) {
          const layout = objectReturnLayout(table, initializer, ctx);
          if (layout >= 0) ctx.objectLayouts[nameId] = layout;
        }
      }
    } else {
      expr(reg, decl.initializer, ctx);
    }
  }
}

//  an increment step: i++, ++i, i--, --i, i += n, i = i + n, ...
export function step(expr: ts.Expression | AstTable, ctx: CompilerContext, index = -1): void {
  if (index >= 0) {
    const table = expr as AstTable;
    const kind = table.kinds[index];
    if (kind === SyntaxKind.PostfixUnaryExpression || kind === SyntaxKind.PrefixUnaryExpression) {
      const operand = table.firstChildren[index];
      const nameId = table.kinds[operand] === SyntaxKind.Identifier ? readIntern(astText(table, operand), ctx) : -1;
      const reg = nameId === -1 ? undefined : readNameId(nameId, ctx);
      const operator = operatorText(table, index);
      if (reg === undefined || (operator !== "++" && operator !== "--")) {
        ctx.warnings.push(`native loop increment at byte ${table.starts[index]} is not lowered`);
        return;
      }
      if (operator === "++") addImm(reg, 1, ctx);
      else subImm(reg, 1, ctx);
      return;
    }
    if (kind === SyntaxKind.BinaryExpression) {
      if (!assignment(table, ctx, index))
        ctx.warnings.push(`native loop assignment at byte ${table.starts[index]} is not lowered`);
      return;
    }
    ctx.warnings.push(`native loop step at byte ${table.starts[index]} is not lowered`);
    return;
  }
  expr = expr as ts.Expression;
  switch (expr.kind) {
    case SyntaxKind.PostfixUnaryExpression:
    case SyntaxKind.PrefixUnaryExpression: {
      const ue = expr as ts.PrefixUnaryExpression | ts.PostfixUnaryExpression;
      if (ue.operand.kind !== SyntaxKind.Identifier ||
          (ue.operator !== SyntaxKind.PlusPlusToken && ue.operator !== SyntaxKind.MinusMinusToken)) {
        warnUnsupported(expr, "this increment/decrement form is not supported", ctx);
        return;
      }
      const reg = readNameId(readIntern(identifierText(ue.operand as ts.Identifier), ctx), ctx);
      if (reg === undefined) {
        warnUnsupported(expr, "increment/decrement target is not a registered variable", ctx);
        return;
      }
      if (ue.operator === SyntaxKind.PlusPlusToken) addImm(reg, 1, ctx);
      else if (ue.operator === SyntaxKind.MinusMinusToken) subImm(reg, 1, ctx);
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

export function resolveCondition(conditionExpr: ts.Expression | AstTable, ctx: CompilerContext, index = -1) {
  return resolveConditionImpl(conditionExpr, ctx, expr, index);
}
