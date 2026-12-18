import type * as ts from "typescript";
import { SyntaxKind, syntaxKindName } from "../parser/syntax";
import { identifierText } from "../parser/identifier";
import type { AstTable } from "../parser/ast";
import { nodeLength, operatorText } from "../parser/ast";
import type { CompilerContext } from "./context";
import { readIntern, readUtf8 } from "../name";
import { readNameId, readNameLocation } from "../name";
import type { Operand } from "./control-flow";
import { cmpJccFalse, addImm, cmp, jccFalse, jmp, loadByte, movReg, movImm, patchJump, pushReg, popReg, subImm, movQXmmFromReg, ucomisd } from "./control-flow";
import type { CmpOp } from "./ops";
import { CMP_EQ, CMP_NE, CMP_LT, CMP_LE, CMP_GT, CMP_GE, cmpOpOf, swapCmp } from "./ops";
import { argvIndex, stringLiteralValue } from "./eval-strings";
import { compareArgvString } from "./eval-argv";
import {
  stringAddr, evalString, getBlob, getBuffer, blobLength, blobType, bufferLength,
  bufferSigned, bufferSize, numericLiteral, objectPropertyOffset, objectPropertySlotById,
  evalSourceString, PROP_UNDEFINED,
} from "./tables";
import { constantNumber } from "./eval-constants";
import { astText } from "./ast-text";
import { expr as evaluateExpression } from "./eval";
import { loadNameLocation } from "./local-storage";
import { isStringValue, knownTruthiness } from "./eval-predicates";
import { floatTableValue, floatValue, isFloatExpression, isFloatTableExpression } from "./arith";
import { callExpression as lowerCallExpression } from "./calls";
import { isIntegerExpression } from "./eval-integers";
import { tableTypeof, typeofExpression } from "./call-types";

const R_R10 = 10;
const R_R11 = 11;
const CONDITION_R_RAX = 0;


const XMM0 = 0;
const XMM1 = 1;

function isTypeScriptIntegerExpression(
  expression: ts.Expression, ctx: CompilerContext, depth = 0,
): boolean {
  if (depth > 64) return false;
  if (expression.kind === SyntaxKind.ParenthesizedExpression)
    return isTypeScriptIntegerExpression((expression as ts.ParenthesizedExpression).expression, ctx, depth + 1);
  if (expression.kind === SyntaxKind.NumericLiteral)
    return Number.isSafeInteger(Number((expression as ts.NumericLiteral).text.replace(/_/g, "")));
  if (expression.kind === SyntaxKind.Identifier) {
    const id = readIntern(identifierText(expression as ts.Identifier), ctx);
    return id >= 0 && ctx.integerVars[id] === 1;
  }
  if (expression.kind === SyntaxKind.PrefixUnaryExpression) {
    const unary = expression as ts.PrefixUnaryExpression;
    return (unary.operator === SyntaxKind.PlusToken ||
      unary.operator === SyntaxKind.MinusToken ||
      unary.operator === SyntaxKind.TildeToken) &&
      isTypeScriptIntegerExpression(unary.operand, ctx, depth + 1);
  }
  if (expression.kind === SyntaxKind.BinaryExpression) {
    const binary = expression as ts.BinaryExpression;
    const operator = binary.operatorToken.kind;
    const integerOperators = [
      SyntaxKind.PlusToken, SyntaxKind.MinusToken, SyntaxKind.AsteriskToken,
      SyntaxKind.PercentToken, SyntaxKind.AmpersandToken, SyntaxKind.BarToken,
      SyntaxKind.CaretToken, SyntaxKind.LessThanLessThanToken,
      SyntaxKind.GreaterThanGreaterThanToken, SyntaxKind.GreaterThanGreaterThanGreaterThanToken,
    ];
    return integerOperators.includes(operator) &&
      isTypeScriptIntegerExpression(binary.left, ctx, depth + 1) &&
      isTypeScriptIntegerExpression(binary.right, ctx, depth + 1);
  }
  return false;
}

function isActiveTableParameter(table: AstTable, index: number, ctx: CompilerContext): boolean {
  if (ctx.activeFunction < 0 || table.kinds[index] !== SyntaxKind.Identifier) return false;
  const nameId = readIntern(astText(table, index), ctx);
  const start = ctx.funcParamStarts[ctx.activeFunction] ?? 0;
  const count = ctx.funcParamCounts[ctx.activeFunction] ?? 0;
  for (let parameter = 0; parameter < count; parameter++)
    if (ctx.funcParamNames[start + parameter] === nameId) return true;
  return false;
}

function emitFloatBooleanResult(
  destination: number, operator: string, ctx: CompilerContext,
): { left: Operand; right: Operand; jcc: number } | undefined {
  const trueJumps: number[] = [];
  let unorderedFalse = -1;
  switch (operator) {
    case "<":
      unorderedFalse = jccFalse(0x8a, ctx);
      trueJumps.push(jccFalse(0x82, ctx)); // JB
      break;
    case "<=":
      unorderedFalse = jccFalse(0x8a, ctx);
      trueJumps.push(jccFalse(0x86, ctx)); // JBE
      break;
    case "==":
    case "===":
      unorderedFalse = jccFalse(0x8a, ctx);
      trueJumps.push(jccFalse(0x84, ctx)); // JE
      break;
    case "!=":
    case "!==":
      trueJumps.push(jccFalse(0x8a, ctx)); // JP
      trueJumps.push(jccFalse(0x85, ctx)); // JNE
      break;
    case ">":
      trueJumps.push(jccFalse(0x87, ctx)); // JA rejects unordered operands.
      break;
    case ">=":
      trueJumps.push(jccFalse(0x83, ctx)); // JAE rejects unordered operands.
      break;
    default:
      return undefined;
  }

  const falseTarget = ctx.instructs.length;
  movImm(destination, 0, ctx);
  const done = jmp(ctx);
  const trueTarget = ctx.instructs.length;
  movImm(destination, 1, ctx);
  const end = ctx.instructs.length;
  if (unorderedFalse !== -1) patchJump(unorderedFalse, falseTarget, ctx);
  for (const jump of trueJumps) patchJump(jump, trueTarget, ctx);
  patchJump(done, end, ctx);
  return { left: { reg: destination }, right: { imm: 0 }, jcc: cmpJccFalse(CMP_NE) };
}

function emitFloatTruthiness(
  destination: number, ctx: CompilerContext,
): { left: Operand; right: Operand; jcc: number } {
  // UCOMISD sets ZF for both signed zero and unordered NaN. Both are falsy.
  const truthy = jccFalse(0x85, ctx); // JNE
  movImm(destination, 0, ctx);
  const done = jmp(ctx);
  const truthyTarget = ctx.instructs.length;
  movImm(destination, 1, ctx);
  patchJump(truthy, truthyTarget, ctx);
  patchJump(done, ctx.instructs.length, ctx);
  return { left: { reg: destination }, right: { imm: 0 }, jcc: cmpJccFalse(CMP_NE) };
}

function resolveTableFloatComparison(
  table: AstTable, left: number, right: number, operator: string, ctx: CompilerContext,
): { left: Operand; right: Operand; jcc: number } | undefined {
  if (!["<", "<=", ">", ">=", "==", "===", "!=", "!=="].includes(operator))
    return undefined;
  if (tableTypeof(table, left, ctx) !== "number" ||
      tableTypeof(table, right, ctx) !== "number" ||
      !(isFloatTableExpression(table, left, ctx) || isFloatTableExpression(table, right, ctx)))
    return undefined;
  if (!(isFloatTableExpression(table, left, ctx) || isIntegerExpression(table, left, ctx)) ||
      !(isFloatTableExpression(table, right, ctx) || isIntegerExpression(table, right, ctx)))
    return undefined;

  const checkpoint = ctx.instructs.length;
  const callOperandCheckpoint = ctx.callOperands.length;
  const callFunctionCheckpoint = ctx.callFuncs.length;
  if (!floatTableValue(CONDITION_R_RAX, table, left, ctx, evaluateExpression)) {
    ctx.instructs.length = checkpoint;
    ctx.callOperands.length = callOperandCheckpoint;
    ctx.callFuncs.length = callFunctionCheckpoint;
    return undefined;
  }
  pushReg(CONDITION_R_RAX, ctx);
  subImm(4, 8, ctx);
  if (!floatTableValue(CONDITION_R_RAX, table, right, ctx, evaluateExpression)) {
    addImm(4, 8, ctx);
    popReg(R_R10, ctx);
    ctx.instructs.length = checkpoint;
    ctx.callOperands.length = callOperandCheckpoint;
    ctx.callFuncs.length = callFunctionCheckpoint;
    return undefined;
  }
  movQXmmFromReg(XMM1, CONDITION_R_RAX, ctx);
  addImm(4, 8, ctx);
  popReg(R_R10, ctx);
  movQXmmFromReg(XMM0, R_R10, ctx);
  ucomisd(XMM0, XMM1, ctx);
  return emitFloatBooleanResult(R_R10, operator, ctx);
}

function resolveTypeScriptFloatComparison(
  left: ts.Expression, right: ts.Expression, operator: string, ctx: CompilerContext,
): { left: Operand; right: Operand; jcc: number } | undefined {
  if (!["<", "<=", ">", ">=", "==", "===", "!=", "!=="].includes(operator))
    return undefined;
  if (!["<", "<=", ">", ">=", "==", "===", "!=", "!=="].includes(operator) ||
      typeofExpression(left, ctx) !== "number" ||
      typeofExpression(right, ctx) !== "number" ||
      !(isFloatExpression(left, ctx) || isFloatExpression(right, ctx)) ||
      !(isFloatExpression(left, ctx) || isTypeScriptIntegerExpression(left, ctx)) ||
      !(isFloatExpression(right, ctx) || isTypeScriptIntegerExpression(right, ctx))) return undefined;

  const checkpoint = ctx.instructs.length;
  const callOperandCheckpoint = ctx.callOperands.length;
  const callFunctionCheckpoint = ctx.callFuncs.length;
  if (!floatValue(left, ctx, evaluateExpression, lowerCallExpression)) {
    ctx.instructs.length = checkpoint;
    ctx.callOperands.length = callOperandCheckpoint;
    ctx.callFuncs.length = callFunctionCheckpoint;
    return undefined;
  }
  pushReg(CONDITION_R_RAX, ctx);
  subImm(4, 8, ctx);
  if (!floatValue(right, ctx, evaluateExpression, lowerCallExpression)) {
    addImm(4, 8, ctx);
    popReg(R_R10, ctx);
    ctx.instructs.length = checkpoint;
    ctx.callOperands.length = callOperandCheckpoint;
    ctx.callFuncs.length = callFunctionCheckpoint;
    return undefined;
  }
  movQXmmFromReg(XMM1, CONDITION_R_RAX, ctx);
  addImm(4, 8, ctx);
  popReg(R_R10, ctx);
  movQXmmFromReg(XMM0, R_R10, ctx);
  ucomisd(XMM0, XMM1, ctx);
  return emitFloatBooleanResult(R_R10, operator, ctx);
}

function resolveTableFloatTruthiness(
  table: AstTable, index: number, ctx: CompilerContext,
): { left: Operand; right: Operand; jcc: number } | undefined {
  if (!isFloatTableExpression(table, index, ctx)) return undefined;
  const checkpoint = ctx.instructs.length;
  if (!floatTableValue(CONDITION_R_RAX, table, index, ctx, evaluateExpression)) {
    ctx.instructs.length = checkpoint;
    return undefined;
  }
  movQXmmFromReg(XMM0, CONDITION_R_RAX, ctx);
  ctx.instructs.push(0x0f, 0x57, 0xc9); // xorps xmm1, xmm1
  ucomisd(XMM0, XMM1, ctx);
  return emitFloatTruthiness(R_R10, ctx);
}

function resolveTypeScriptFloatTruthiness(
  expression: ts.Expression, ctx: CompilerContext,
): { left: Operand; right: Operand; jcc: number } | undefined {
  if (!isFloatExpression(expression, ctx)) return undefined;
  const checkpoint = ctx.instructs.length;
  const callOperandCheckpoint = ctx.callOperands.length;
  const callFunctionCheckpoint = ctx.callFuncs.length;
  if (!floatValue(expression, ctx, evaluateExpression, lowerCallExpression)) {
    ctx.instructs.length = checkpoint;
    ctx.callOperands.length = callOperandCheckpoint;
    ctx.callFuncs.length = callFunctionCheckpoint;
    return undefined;
  }
  movQXmmFromReg(XMM0, CONDITION_R_RAX, ctx);
  ctx.instructs.push(0x0f, 0x57, 0xc9);
  ucomisd(XMM0, XMM1, ctx);
  return emitFloatTruthiness(R_R10, ctx);
}

function processNodeEnv(table: AstTable, index: number): boolean {
  if (table.kinds[index] !== SyntaxKind.PropertyAccessExpression) return false;
  const receiver = table.firstChildren[index];
  const property = table.nextSiblings[receiver];
  if (property === -1 || readUtf8(table.source, table.starts[property], nodeLength(table, property)) !== "NODE_ENV" ||
      table.kinds[receiver] !== SyntaxKind.PropertyAccessExpression) return false;
  const root = table.firstChildren[receiver];
  const member = table.nextSiblings[root];
  return root !== -1 && member !== -1 && table.kinds[root] === SyntaxKind.Identifier &&
    table.kinds[member] === SyntaxKind.Identifier &&
    readUtf8(table.source, table.starts[root], nodeLength(table, root)) === "process" &&
    readUtf8(table.source, table.starts[member], nodeLength(table, member)) === "env";
}

// Compare process.env.NODE_ENV with a literal at source process entry. Linux
// places envp after argv and its null terminator on the initial stack.
function nodeEnvExpectedValue(table: AstTable, literal: number, ctx: CompilerContext): string | undefined {
  if (ctx.localNames || table.kinds[literal] !== SyntaxKind.StringLiteral) return undefined;
  const raw = readUtf8(table.source, table.starts[literal], nodeLength(table, literal));
  if (raw.length < 2 || raw[0] !== "'" && raw[0] !== '"' || raw[raw.length - 1] !== raw[0]) return undefined;
  const expected = "NODE_ENV=" + raw.slice(1, -1);
  for (let i = 0; i < expected.length; i++)
    if (expected.charCodeAt(i) > 0x7f) return undefined;
  return expected;
}

function patchNodeEnvMismatches(mismatches: number[], ctx: CompilerContext): void {
  for (let index = 0; index < mismatches.length; index++)
    patchJump(mismatches[index], ctx.instructs.length, ctx);
}

function emitNodeEnvCandidate(expected: string, ctx: CompilerContext, scan: number): number {
  movReg(9, R_R11, ctx);
  const mismatches: number[] = [];
  for (let i = 0; i <= expected.length; i++) {
    loadByte(R_R11, 9, i, ctx);
    cmp({ reg: R_R11 }, { imm: i === expected.length ? 0 : expected.charCodeAt(i) }, ctx);
    mismatches.push(jccFalse(cmpJccFalse(CMP_EQ), ctx));
  }
  movImm(CONDITION_R_RAX, 1, ctx);
  const found = jmp(ctx);
  patchNodeEnvMismatches(mismatches, ctx);
  addImm(10, 8, ctx);
  patchJump(jmp(ctx), scan, ctx);
  return found;
}

function emitNodeEnvScan(expected: string, ctx: CompilerContext): void {
  // r10 = envp; r11 = current environment string; r9 = candidate scan pointer.
  ctx.instructs.push(
    0x4c, 0x8b, 0x14, 0x24,
    0x49, 0xc1, 0xe2, 0x03,
    0x4e, 0x8d, 0x54, 0x14, 0x10,
  );
  const scan = ctx.instructs.length;
  ctx.instructs.push(0x4d, 0x8b, 0x1a);
  cmp({ reg: R_R11 }, { imm: 0 }, ctx);
  const noMoreEntries = jccFalse(cmpJccFalse(CMP_NE), ctx);
  const found = emitNodeEnvCandidate(expected, ctx, scan);
  patchJump(noMoreEntries, ctx.instructs.length, ctx);
  movImm(CONDITION_R_RAX, 0, ctx);
  patchJump(found, ctx.instructs.length, ctx);
}

function compareNodeEnv(table: AstTable, literal: number, ctx: CompilerContext): boolean {
  const expected = nodeEnvExpectedValue(table, literal, ctx);
  if (expected === undefined) return false;
  emitNodeEnvScan(expected, ctx);
  return true;
}

export function resolveOperand(
  expr: ts.Expression, ctx: CompilerContext, scratch = R_R10,
): Operand | undefined {
  if (expr.kind === SyntaxKind.NumericLiteral)
    return { imm: Number((expr as ts.NumericLiteral).text) };
  if (expr.kind === SyntaxKind.Identifier) {
    const location = readNameLocation(readIntern(identifierText(expr as ts.Identifier), ctx), ctx);
    if (location?.kind === "global" && location.register !== undefined) return { reg: location.register };
    if (location) {
      loadNameLocation(scratch, location, ctx.functionFrame ?? undefined, ctx);
      return { reg: scratch };
    }
    const reg = readNameId(readIntern(identifierText(expr as ts.Identifier), ctx), ctx);
    return reg !== undefined ? { reg } : undefined;
  }
  return undefined;
}

// Materialize an AST-table logical condition as 0 or 1 while preserving
// short-circuit evaluation. This is needed by compound conditions in selfhost.
type BooleanLoweringState = { falseJumps: number[]; doneJumps: number[] };

function appendConditionFalseJump(
  table: AstTable, index: number, ctx: CompilerContext, state: BooleanLoweringState,
): boolean {
  const condition = resolveCondition(table, ctx, index);
  if (!condition) return false;
  cmp(condition.left, condition.right, ctx);
  state.falseJumps.push(jccFalse(condition.jcc, ctx));
  return true;
}

function emitAndBranches(
  dest: number, table: AstTable, rightIndex: number, leftJcc: number,
  state: BooleanLoweringState, ctx: CompilerContext,
): boolean {
  state.falseJumps.push(jccFalse(leftJcc, ctx));
  if (!appendConditionFalseJump(table, rightIndex, ctx, state)) return false;
  movImm(dest, 1, ctx);
  state.doneJumps.push(jmp(ctx));
  return true;
}

function emitOrLeftTrueBranch(dest: number, leftJcc: number, state: BooleanLoweringState, ctx: CompilerContext): void {
  const testRight = jccFalse(leftJcc, ctx);
  movImm(dest, 1, ctx);
  state.doneJumps.push(jmp(ctx));
  patchJump(testRight, ctx.instructs.length, ctx);
}

function emitOrBranches(
  dest: number, table: AstTable, rightIndex: number, leftJcc: number,
  state: BooleanLoweringState, ctx: CompilerContext,
): boolean {
  emitOrLeftTrueBranch(dest, leftJcc, state, ctx);
  if (!appendConditionFalseJump(table, rightIndex, ctx, state)) return false;
  movImm(dest, 1, ctx);
  state.doneJumps.push(jmp(ctx));
  return true;
}

function patchBooleanJumps(jumps: number[], target: number, ctx: CompilerContext): void {
  for (let index = 0; index < jumps.length; index++)
    patchJump(jumps[index], target, ctx);
}

function emitBooleanResult(dest: number, state: BooleanLoweringState, ctx: CompilerContext): void {
  const falseTarget = ctx.instructs.length;
  movImm(dest, 0, ctx);
  const end = ctx.instructs.length;
  patchBooleanJumps(state.falseJumps, falseTarget, ctx);
  patchBooleanJumps(state.doneJumps, end, ctx);
}

function astBooleanValue(dest: number, table: AstTable, index: number, ctx: CompilerContext): boolean {
  const checkpoint = ctx.instructs.length;
  const left = resolveCondition(table, ctx, table.firstChildren[index]);
  if (!left) {
    ctx.instructs.length = checkpoint;
    return false;
  }
  cmp(left.left, left.right, ctx);
  const state: BooleanLoweringState = { falseJumps: [], doneJumps: [] };
  if (operatorText(table, index) === "&&") {
    if (!emitAndBranches(dest, table, table.nextSiblings[table.firstChildren[index]], left.jcc, state, ctx)) {
      ctx.instructs.length = checkpoint;
      return false;
    }
  } else if (!emitOrBranches(dest, table, table.nextSiblings[table.firstChildren[index]], left.jcc, state, ctx)) {
    ctx.instructs.length = checkpoint;
    return false;
  }
  emitBooleanResult(dest, state, ctx);
  return true;
}

function resolveTablePrefixCondition(table: AstTable, index: number, ctx: CompilerContext)
  : { left: Operand; right: Operand; jcc: number } | undefined {
  const condition = resolveTableCondition(table, table.firstChildren[index], ctx);
  if (condition) return { ...condition, jcc: condition.jcc ^ 1 };
  if (!evaluateExpression(R_R10, table, ctx, table.firstChildren[index])) return undefined;
  return { left: { reg: R_R10 }, right: { imm: 0 }, jcc: cmpJccFalse(CMP_NE) ^ 1 };
}

function resolveNumericTableOperand(table: AstTable, operand: number, scratch: number, ctx: CompilerContext): Operand | undefined {
  if (Number.isSafeInteger(Number(readUtf8(table.source, table.starts[operand], nodeLength(table, operand)).replace(/_/g, ""))) &&
      Number(readUtf8(table.source, table.starts[operand], nodeLength(table, operand)).replace(/_/g, "")) >= -0x80000000 &&
      Number(readUtf8(table.source, table.starts[operand], nodeLength(table, operand)).replace(/_/g, "")) <= 0x7fffffff)
    return { imm: Number(readUtf8(table.source, table.starts[operand], nodeLength(table, operand)).replace(/_/g, "")) };
  return evaluateExpression(scratch, table, ctx, operand) ? { reg: scratch } : undefined;
}

function resolveIdentifierTableOperand(table: AstTable, operand: number, scratch: number, ctx: CompilerContext): Operand | undefined {
  const location = readNameLocation(readIntern(readUtf8(table.source, table.starts[operand], nodeLength(table, operand)), ctx), ctx);
  if (location?.kind === "global" && location.register !== undefined) return { reg: location.register };
  if (location) {
    loadNameLocation(scratch, location, ctx.functionFrame ?? undefined, ctx);
    return { reg: scratch };
  }
  const reg = readNameId(readIntern(readUtf8(table.source, table.starts[operand], nodeLength(table, operand)), ctx), ctx);
  return reg === undefined
    ? (evaluateExpression(scratch, table, ctx, operand) ? { reg: scratch } : undefined)
    : { reg };
}

function resolveOtherTableOperand(table: AstTable, operand: number, scratch: number, ctx: CompilerContext): Operand | undefined {
  return evaluateExpression(scratch, table, ctx, operand) ? { reg: scratch } : undefined;
}

function resolveTableOperand(table: AstTable, operand: number, scratch: number, ctx: CompilerContext): Operand | undefined {
  if (table.kinds[operand] === SyntaxKind.NumericLiteral)
    return resolveNumericTableOperand(table, operand, scratch, ctx);
  if (table.kinds[operand] === SyntaxKind.Identifier)
    return resolveIdentifierTableOperand(table, operand, scratch, ctx);
  return resolveOtherTableOperand(table, operand, scratch, ctx);
}


// Resolve statically-known own-property membership for object literals and
// function parameters whose layout was inferred from their call sites.
function staticLiteralString(table: AstTable, node: number, ctx: CompilerContext, depth = 0): string | undefined {
  if (node < 0 || depth > 32) return undefined;
  while (table.kinds[node] === SyntaxKind.ParenthesizedExpression)
    node = table.firstChildren[node];
  const kind = table.kinds[node];
  if (kind === SyntaxKind.StringLiteral || kind === SyntaxKind.NoSubstitutionTemplateLiteral) {
    const raw = readUtf8(table.source, table.starts[node], nodeLength(table, node));
    for (let index = 1; index < raw.length - 1; index++) {
      if (raw[index] !== "\\") continue;
      const escaped = raw[++index];
      if (escaped === undefined || !["\\", "'", "\"", "n", "r", "t", "0"].includes(escaped)) return undefined;
    }
    return evalSourceString(table, node, ctx);
  }
  if (kind !== SyntaxKind.BinaryExpression || operatorText(table, node) !== "+")
    return undefined;
  const left = table.firstChildren[node];
  const right = left < 0 ? -1 : table.nextSiblings[left];
  const a = staticLiteralString(table, left, ctx, depth + 1);
  const b = a === undefined ? undefined : staticLiteralString(table, right, ctx, depth + 1);
  return a === undefined || b === undefined ? undefined : a + b;
}

function staticPropertyKey(table: AstTable, node: number, ctx: CompilerContext): string | undefined {
  while (node >= 0 && (
    table.kinds[node] === SyntaxKind.ParenthesizedExpression ||
    table.kinds[node] === SyntaxKind.AsExpression ||
    table.kinds[node] === SyntaxKind.NonNullExpression ||
    table.kinds[node] === SyntaxKind.SatisfiesExpression
  )) node = table.firstChildren[node];
  if (node < 0) return undefined;
  const stringValue = staticLiteralString(table, node, ctx);
  if (stringValue !== undefined) return stringValue;
  const kind = table.kinds[node];
  if (kind === SyntaxKind.NumericLiteral) {
    const value = Number(readUtf8(table.source, table.starts[node], nodeLength(table, node)).replace(/_/g, ""));
    return Number.isFinite(value) ? String(value) : undefined;
  }
  if (kind === SyntaxKind.TrueKeyword) return "true";
  if (kind === SyntaxKind.FalseKeyword) return "false";
  if (kind === SyntaxKind.NullKeyword) return "null";
  if (kind === SyntaxKind.Identifier) {
    const name = readUtf8(table.source, table.starts[node], nodeLength(table, node));
    if (name === "undefined" || name === "NaN" || name === "Infinity") return name;
  }
  const numeric = constantNumber(table, node, ctx);
  return numeric !== undefined && Number.isFinite(numeric) ? String(numeric) : undefined;
}

function staticObjectValue(table: AstTable, node: number, ctx: CompilerContext): boolean {
  while (node >= 0 && table.kinds[node] === SyntaxKind.ParenthesizedExpression)
    node = table.firstChildren[node];
  if (node < 0) return false;
  const kind = table.kinds[node];
  if (kind === SyntaxKind.NumericLiteral || kind === SyntaxKind.StringLiteral ||
      kind === SyntaxKind.NoSubstitutionTemplateLiteral || kind === SyntaxKind.TrueKeyword ||
      kind === SyntaxKind.FalseKeyword || kind === SyntaxKind.NullKeyword) return true;
  if (kind === SyntaxKind.PrefixUnaryExpression || kind === SyntaxKind.BinaryExpression)
    return constantNumber(table, node, ctx) !== undefined;
  return false;
}

function inheritedObjectProperty(property: string): boolean {
  return [
    "__defineGetter__", "__defineSetter__", "__lookupGetter__", "__lookupSetter__",
    "__proto__", "constructor", "hasOwnProperty", "isPrototypeOf",
    "propertyIsEnumerable", "toLocaleString", "toString", "valueOf",
  ].includes(property);
}

function literalObjectHasProperty(
  table: AstTable, object: number, property: string, ctx: CompilerContext, depth = 0,
): boolean | undefined {
  if (depth > 32) return undefined;
  let incomplete = false;
  let found = false;
  for (let member = table.firstChildren[object]; member !== -1; member = table.nextSiblings[member]) {
    const kind = table.kinds[member];
    if (kind === SyntaxKind.SpreadAssignment) {
      const source = table.firstChildren[member];
      if (source < 0) { incomplete = true; continue; }
      const spreadObject = knownTableObjectHasProperty(table, source, property, ctx, depth + 1);
      if (spreadObject === true) found = true;
      if (spreadObject === undefined) incomplete = true;
      continue;
    }
    if (kind !== SyntaxKind.PropertyAssignment && kind !== SyntaxKind.ShorthandPropertyAssignment) {
      incomplete = true;
      continue;
    }
    const name = table.firstChildren[member];
    if (name < 0) { incomplete = true; continue; }
    const nameKind = table.kinds[name];
    let key: string | undefined;
    if (nameKind === SyntaxKind.Identifier) key = readUtf8(table.source, table.starts[name], nodeLength(table, name));
    else key = staticPropertyKey(table, name, ctx);
    if (key === undefined) { incomplete = true; continue; }
    if (kind !== SyntaxKind.PropertyAssignment) {
      // A shorthand reads a variable during object construction; this static
      // path must not erase a possible ReferenceError or other evaluation.
      incomplete = true;
      continue;
    }
    const value = table.nextSiblings[name];
    if (value < 0 || !staticObjectValue(table, value, ctx)) {
      incomplete = true;
      continue;
    }
    if (key === property) found = true;
  }
  if (incomplete) return undefined;
  // Ordinary object literals inherit Object.prototype. Do not claim these
  // names are absent unless an own property was found above.
  if (found) return true;
  if (inheritedObjectProperty(property)) return undefined;
  return false;
}

function knownTableObjectHasProperty(
  table: AstTable, objectNode: number, property: string, ctx: CompilerContext, depth = 0,
): boolean | undefined {
  if (depth > 32) return undefined;
  let object = objectNode;
  while (object !== -1 && (
    table.kinds[object] === SyntaxKind.ParenthesizedExpression ||
    table.kinds[object] === SyntaxKind.AsExpression ||
    table.kinds[object] === SyntaxKind.NonNullExpression ||
    table.kinds[object] === SyntaxKind.SatisfiesExpression
  )) object = table.firstChildren[object];
  if (object < 0) return undefined;

  if (table.kinds[object] === SyntaxKind.ObjectLiteralExpression)
    return literalObjectHasProperty(table, object, property, ctx, depth + 1);

  if (table.kinds[object] !== SyntaxKind.Identifier) return undefined;
  // Calls may mutate an object through an alias or imported/plugin function.
  // Without escape analysis, a pre-call object layout is not proof of current
  // own-property presence.
  if (ctx.callOperands.length > 0 || ctx.importOffsets.length > 0) return undefined;
  const id = readIntern(astText(table, object), ctx);
  if (id < 0) return undefined;
  let layout = ctx.objectLayouts[id] ?? -1;
  if (ctx.activeFunction >= 0) {
    const start = ctx.funcParamStarts[ctx.activeFunction] ?? 0;
    const count = ctx.funcParamCounts[ctx.activeFunction] ?? 0;
    for (let parameter = 0; parameter < count; parameter++) {
      if (ctx.funcParamNames[start + parameter] !== id) continue;
      const layoutIndex = start + parameter;
      const state = ctx.funcParamLayoutStates[layoutIndex] ?? 0;
      if (state === 1) layout = ctx.funcParamLayoutIds[layoutIndex];
      else if (state === 2) return undefined;
      break;
    }
  }
  if (layout < 0) return undefined;
  const slot = objectPropertySlotById(layout, readIntern(property, ctx), ctx);
  if (slot < 0) {
    if ([
      "__defineGetter__", "__defineSetter__", "__lookupGetter__", "__lookupSetter__",
      "__proto__", "constructor", "hasOwnProperty", "isPrototypeOf",
      "propertyIsEnumerable", "toLocaleString", "toString", "valueOf",
    ].includes(property)) return undefined;
    return false;
  }
  if (ctx.objectPropValueTypes[slot] !== PROP_UNDEFINED) return true;
  return inheritedObjectProperty(property) ? undefined : false;
}

function resolveTableComparison(table: AstTable, index: number, ctx: CompilerContext)
  : { left: Operand; right: Operand; jcc: number } | undefined {
  const operator = operatorText(table, index);
  if (operator === "in") {
    const propertyNode = table.firstChildren[index];
    const objectNode = propertyNode === -1 ? -1 : table.nextSiblings[propertyNode];
    if (propertyNode === -1 || objectNode === -1) return undefined;
    const key = staticPropertyKey(table, propertyNode, ctx);
    if (key === undefined) return undefined;
    const present = knownTableObjectHasProperty(table, objectNode, key, ctx);
    if (present === undefined) return undefined;
    movImm(R_R10, present ? 1 : 0, ctx);
    return { left: { reg: R_R10 }, right: { imm: 0 }, jcc: cmpJccFalse(CMP_NE) };
  }
  const leftNode = table.firstChildren[index];
  const rightNode = leftNode < 0 ? -1 : table.nextSiblings[leftNode];
  if (leftNode < 0 || rightNode < 0) return undefined;
  const op = ({
    "==": CMP_EQ, "===": CMP_EQ, "!=": CMP_NE, "!==": CMP_NE,
    "<": CMP_LT, "<=": CMP_LE, ">": CMP_GT, ">=": CMP_GE,
  } as Record<string, CmpOp>)[operator];
  if (isFloatTableExpression(table, leftNode, ctx) ||
      isFloatTableExpression(table, rightNode, ctx))
    return resolveTableFloatComparison(table, leftNode, rightNode, operator, ctx);
  if (tableTypeof(table, leftNode, ctx) === "number" &&
      tableTypeof(table, rightNode, ctx) === "number" &&
      (!isIntegerExpression(table, leftNode, ctx) || !isIntegerExpression(table, rightNode, ctx)))
    return undefined;
  if ((isActiveTableParameter(table, leftNode, ctx) || isActiveTableParameter(table, rightNode, ctx)) &&
      (tableTypeof(table, leftNode, ctx) === undefined || tableTypeof(table, rightNode, ctx) === undefined))
    return undefined;
  if (op === undefined) {
    if (!evaluateExpression(R_R10, table, ctx, index)) return undefined;
    return { left: { reg: R_R10 }, right: { imm: 0 }, jcc: cmpJccFalse(CMP_NE) };
  }
  if (op === CMP_EQ || op === CMP_NE) {
    const leftNode = table.firstChildren[index];
    const rightNode = table.nextSiblings[leftNode];
    const leftArgv = argvIndex(table, leftNode);
    const rightArgv = argvIndex(table, rightNode);
    const rightValue = leftArgv === undefined ? undefined : stringLiteralValue(table, rightNode);
    const leftValue = rightArgv === undefined ? undefined : stringLiteralValue(table, leftNode);
    const argv = leftArgv ?? rightArgv;
    const value = rightValue ?? leftValue;
    if (argv !== undefined && value !== undefined) {
      if (!compareArgvString(CONDITION_R_RAX, argv, value, ctx)) return undefined;
      return {
        left: { reg: CONDITION_R_RAX },
        right: { imm: op === CMP_EQ ? 1 : 0 },
        jcc: cmpJccFalse(CMP_EQ),
      };
    }
  }
  let left = resolveTableOperand(table, table.firstChildren[index], R_R10, ctx);
  let right = resolveTableOperand(table, table.nextSiblings[table.firstChildren[index]], R_R11, ctx);
  if (!left || !right) return undefined;
  if ("imm" in left && "imm" in right) {
    const a = left.imm;
    const b = right.imm;
    const matched = op === CMP_EQ ? a === b
      : op === CMP_NE ? a !== b
      : op === CMP_LT ? a < b
      : op === CMP_LE ? a <= b
      : op === CMP_GT ? a > b
      : a >= b;
    movImm(R_R10, matched ? 1 : 0, ctx);
    return { left: { reg: R_R10 }, right: { imm: 0 }, jcc: cmpJccFalse(CMP_NE) };
  }
  if ("imm" in left && "reg" in right) {
    [left, right] = [right, left];
    return { left, right, jcc: cmpJccFalse(swapCmp(op)) };
  }
  return "reg" in left ? { left, right, jcc: cmpJccFalse(op) } : undefined;
}

function resolveTableBinaryCondition(table: AstTable, index: number, ctx: CompilerContext)
  : { left: Operand; right: Operand; jcc: number } | undefined {
  const operator = operatorText(table, index);
  if (operator === "&&" || operator === "||") {
    if (!astBooleanValue(R_R10, table, index, ctx)) return undefined;
    return { left: { reg: R_R10 }, right: { imm: 0 }, jcc: cmpJccFalse(CMP_NE) };
  }
  const comparison = operator === "==" || operator === "===" ? CMP_EQ :
    operator === "!=" || operator === "!==" ? CMP_NE : undefined;
  if (comparison !== undefined &&
      (processNodeEnv(table, table.firstChildren[index]) &&
        compareNodeEnv(table, table.nextSiblings[table.firstChildren[index]], ctx) ||
       processNodeEnv(table, table.nextSiblings[table.firstChildren[index]]) &&
        compareNodeEnv(table, table.firstChildren[index], ctx)))
    return { left: { reg: CONDITION_R_RAX }, right: { imm: 1 }, jcc: cmpJccFalse(comparison) };
  return resolveTableComparison(table, index, ctx);
}

// JavaScript string truthiness is based on length, not on the address of
// the interned/runtime string. Convert C-string pointers to a 0/1 condition.
function resolveStringTruthiness(pointerRegister: number, ctx: CompilerContext)
  : { left: Operand; right: Operand; jcc: number } {
  cmp({ reg: pointerRegister }, { imm: 0 }, ctx);
  const nullPointer = jccFalse(cmpJccFalse(CMP_NE), ctx);
  loadByte(R_R11, pointerRegister, 0, ctx);
  cmp({ reg: R_R11 }, { imm: 0 }, ctx);
  const emptyString = jccFalse(cmpJccFalse(CMP_NE), ctx);

  movImm(R_R10, 1, ctx);
  const done = jmp(ctx);
  const falsy = ctx.instructs.length;
  patchJump(nullPointer, falsy, ctx);
  patchJump(emptyString, falsy, ctx);
  movImm(R_R10, 0, ctx);
  patchJump(done, ctx.instructs.length, ctx);
  return { left: { reg: R_R10 }, right: { imm: 0 }, jcc: cmpJccFalse(CMP_NE) };
}

function resolveTableCondition(table: AstTable, index: number, ctx: CompilerContext)
  : { left: Operand; right: Operand; jcc: number } | undefined {
  while (index >= 0 && (
    table.kinds[index] === SyntaxKind.ParenthesizedExpression ||
    table.kinds[index] === SyntaxKind.AsExpression ||
    table.kinds[index] === SyntaxKind.NonNullExpression ||
    table.kinds[index] === SyntaxKind.SatisfiesExpression
  ))
    index = table.firstChildren[index];
  if (index < 0) return undefined;
  const kind = table.kinds[index];
  if (kind === SyntaxKind.PrefixUnaryExpression && operatorText(table, index) === "!")
    return resolveTablePrefixCondition(table, index, ctx);
  const known = knownTruthiness(table, index, ctx);
  if (known !== undefined) {
    movImm(R_R10, known ? 1 : 0, ctx);
    return { left: { reg: R_R10 }, right: { imm: 0 }, jcc: cmpJccFalse(CMP_NE) };
  }
  if (isFloatTableExpression(table, index, ctx))
    return resolveTableFloatTruthiness(table, index, ctx);
  if (kind === SyntaxKind.BinaryExpression) {
    const operator = operatorText(table, index);
    if (operator !== "&&" && operator !== "||" &&
        tableTypeof(table, index, ctx) === "number" &&
        !isIntegerExpression(table, index, ctx)) return undefined;
    return resolveTableBinaryCondition(table, index, ctx);
  }
  if (tableTypeof(table, index, ctx) === "number" &&
      !isIntegerExpression(table, index, ctx)) return undefined;
  if (isActiveTableParameter(table, index, ctx)) return undefined;
  if (!evaluateExpression(R_R10, table, ctx, index)) return undefined;
  if (isStringValue(table, index, ctx))
    return resolveStringTruthiness(R_R10, ctx);
  return { left: { reg: R_R10 }, right: { imm: 0 }, jcc: cmpJccFalse(CMP_NE) };
}

function resolveMissingPropertyComparison(be: ts.BinaryExpression, op: CmpOp, ctx: CompilerContext)
  : { left: Operand; right: Operand; jcc: number } | undefined {
  const missingLeft = isMissingObjectProperty(be.left, ctx);
  const missingRight = isMissingObjectProperty(be.right, ctx);
  if ((missingLeft && numericLiteral(be.right) !== undefined) ||
      (missingRight && numericLiteral(be.left) !== undefined)) {
    movImm(R_R10, op === CMP_NE ? 1 : 0, ctx);
    return { left: { reg: R_R10 }, right: { imm: 0 }, jcc: cmpJccFalse(CMP_NE) };
  }
  return undefined;
}

function resolveTypeScriptBinaryOperands(be: ts.BinaryExpression, op: CmpOp, ctx: CompilerContext)
  : { left: Operand; right: Operand; jcc: number } | undefined {
  let left = resolveOperand(be.left, ctx);
  let right = resolveOperand(be.right, ctx);
  if (!left && materializeComparisonSide(be.left, R_R10, ctx, be)) left = { reg: R_R10 };
  if (!right && materializeComparisonSide(be.right, R_R11, ctx, be)) right = { reg: R_R11 };
  if (!left || !right) return undefined;
  if ("imm" in left && "reg" in right) {
    [left, right] = [right, left];
    op = swapCmp(op);
  }
  if (!("reg" in left)) return undefined;
  return { left, right, jcc: cmpJccFalse(op) };
}

function resolveTypeScriptCondition(expr: ts.Expression, ctx: CompilerContext)
  : { left: Operand; right: Operand; jcc: number } | undefined {
  if (expr.kind === SyntaxKind.BinaryExpression &&
      ((expr as ts.BinaryExpression).operatorToken.kind === SyntaxKind.AmpersandAmpersandToken ||
       (expr as ts.BinaryExpression).operatorToken.kind === SyntaxKind.BarBarToken)) {
    if (!booleanValue(R_R10, expr, ctx)) return undefined;
    return { left: { reg: R_R10 }, right: { imm: 0 }, jcc: cmpJccFalse(CMP_NE) };
  }
  if (expr.kind === SyntaxKind.PrefixUnaryExpression &&
      (expr as ts.PrefixUnaryExpression).operator === SyntaxKind.ExclamationToken) {
    const inner = resolveTypeScriptCondition((expr as ts.PrefixUnaryExpression).operand, ctx);
    return inner ? { ...inner, jcc: inner.jcc ^ 1 } : undefined;
  }
  if (expr.kind !== SyntaxKind.BinaryExpression) {
    if (isFloatExpression(expr, ctx))
      return resolveTypeScriptFloatTruthiness(expr, ctx);
    if (typeofExpression(expr, ctx) === "number" &&
        !isTypeScriptIntegerExpression(expr, ctx)) return undefined;
    if (!evaluateExpression(R_R10, expr, ctx)) return undefined;
    if (typeofExpression(expr, ctx) === "string")
      return resolveStringTruthiness(R_R10, ctx);
    return { left: { reg: R_R10 }, right: { imm: 0 }, jcc: cmpJccFalse(CMP_NE) };
  }
  const be = expr as ts.BinaryExpression;
  const op = cmpOpOf(be.operatorToken.kind);
  if (op === undefined) {
    // A non-comparison binary expression can still produce an IEEE-754 Number.
    if (isFloatExpression(expr, ctx))
      return resolveTypeScriptFloatTruthiness(expr, ctx);
    if (typeofExpression(expr, ctx) === "number" &&
        !isTypeScriptIntegerExpression(expr, ctx)) return undefined;
    // Materialise other values and use string-length truthiness when needed.
    if (!evaluateExpression(R_R10, expr, ctx)) return undefined;
    if (typeofExpression(expr, ctx) === "string")
      return resolveStringTruthiness(R_R10, ctx);
    return { left: { reg: R_R10 }, right: { imm: 0 }, jcc: cmpJccFalse(CMP_NE) };
  }
  if (isFloatExpression(be.left, ctx) || isFloatExpression(be.right, ctx))
    return resolveTypeScriptFloatComparison(be.left, be.right, be.operatorToken.getText(), ctx);
  if (typeofExpression(be.left, ctx) === "number" &&
      typeofExpression(be.right, ctx) === "number" &&
      (!isTypeScriptIntegerExpression(be.left, ctx) || !isTypeScriptIntegerExpression(be.right, ctx)))
    return undefined;
  const missing = resolveMissingPropertyComparison(be, op, ctx);
  return missing ?? resolveTypeScriptBinaryOperands(be, op, ctx);
}

// Resolve an if condition to a register/immediate comparison plus the
// conditional-jump opcode taken when that comparison is false.
export function resolveCondition(expr: ts.Expression | AstTable, ctx: CompilerContext, index = -1)
  : { left: Operand; right: Operand; jcc: number } | undefined {
  return index >= 0
    ? resolveTableCondition(expr as AstTable, index, ctx)
    : resolveTypeScriptCondition(expr as ts.Expression, ctx);
}

function isMissingObjectProperty(expr: ts.Expression, ctx: CompilerContext): boolean {
  if (expr.kind !== SyntaxKind.PropertyAccessExpression) return false;
  const access = expr as ts.PropertyAccessExpression;
  if (access.expression.kind !== SyntaxKind.Identifier) return false;
  const name = identifierText(access.expression as ts.Identifier);
  const id = readIntern(name, ctx);
  return id !== -1 && ctx.objectLayouts[id] !== undefined &&
    objectPropertyOffset(name, identifierText(access.name), ctx) === -1;
}

// Materialize a condition as 0 or 1. Logical operators branch around the
// right operand so calls and other side effects obey JavaScript short-circuiting.
function booleanValue(dest: number, expr: ts.Expression, ctx: CompilerContext): boolean {
  const checkpoint = ctx.instructs.length;
  if (expr.kind === SyntaxKind.BinaryExpression) {
    const binary = expr as ts.BinaryExpression;
    const operator = binary.operatorToken.kind;
    if (operator === SyntaxKind.AmpersandAmpersandToken) {
      const left = resolveCondition(binary.left, ctx);
      if (!left) return false;
      cmp(left.left, left.right, ctx);
      const leftFalse = jccFalse(left.jcc, ctx);

      const right = resolveCondition(binary.right, ctx);
      if (!right) {
        ctx.instructs.length = checkpoint;
        return false;
      }
      cmp(right.left, right.right, ctx);
      const rightFalse = jccFalse(right.jcc, ctx);

      movImm(dest, 1, ctx);
      const done = jmp(ctx);
      const falseTarget = ctx.instructs.length;
      movImm(dest, 0, ctx);
      const end = ctx.instructs.length;
      patchJump(leftFalse, falseTarget, ctx);
      patchJump(rightFalse, falseTarget, ctx);
      patchJump(done, end, ctx);
      return true;
    }

    if (operator === SyntaxKind.BarBarToken) {
      const left = resolveCondition(binary.left, ctx);
      if (!left) return false;
      cmp(left.left, left.right, ctx);
      const testRight = jccFalse(left.jcc, ctx);
      movImm(dest, 1, ctx);
      const leftDone = jmp(ctx);
      patchJump(testRight, ctx.instructs.length, ctx);

      const right = resolveCondition(binary.right, ctx);
      if (!right) {
        ctx.instructs.length = checkpoint;
        return false;
      }
      cmp(right.left, right.right, ctx);
      const rightFalse = jccFalse(right.jcc, ctx);
      movImm(dest, 1, ctx);
      const rightDone = jmp(ctx);
      patchJump(rightFalse, ctx.instructs.length, ctx);
      movImm(dest, 0, ctx);

      const end = ctx.instructs.length;
      patchJump(leftDone, end, ctx);
      patchJump(rightDone, end, ctx);
      return true;
    }
  }

  const condition = resolveCondition(expr, ctx);
  if (!condition) {
    ctx.instructs.length = checkpoint;
    return false;
  }
  cmp(condition.left, condition.right, ctx);
  const falseJump = jccFalse(condition.jcc, ctx);
  movImm(dest, 1, ctx);
  const done = jmp(ctx);
  patchJump(falseJump, ctx.instructs.length, ctx);
  movImm(dest, 0, ctx);
  patchJump(done, ctx.instructs.length, ctx);
  return true;
}

// Materialise a constant-index element read into `reg` for use as a comparison
// operand. Restricted to literal indices so the two sides never share a scratch.
function materializeComparisonSide(expr: ts.Expression, reg: number, ctx: CompilerContext): boolean {
  if (expr.kind === SyntaxKind.ElementAccessExpression || expr.kind === SyntaxKind.PropertyAccessExpression)
    return evaluateExpression(reg, expr, ctx);
  return false;
}
