import type * as ts from "typescript";
import { SyntaxKind, syntaxKindName } from "../parser/syntax";
import { identifierText } from "../parser/identifier";
import type { AstTable } from "../parser/ast";
import { nodeLength, operatorText } from "../parser/ast";
import type { CompilerContext } from "./context";
import { readIntern, readUtf8 } from "../name";
import { readNameId } from "../name";
import type { Operand } from "./control-flow";
import { cmpJccFalse, addImm, cmp, jccFalse, jmp, loadByte, movReg, movImm, patchJump } from "./control-flow";
import type { CmpOp } from "./ops";
import { CMP_EQ, CMP_NE, CMP_LT, CMP_LE, CMP_GT, CMP_GE, cmpOpOf, swapCmp } from "./ops";
import { stringAddr, evalString, getBlob, getBuffer, blobLength, blobType, bufferLength, bufferSigned, bufferSize, numericLiteral, objectPropertyOffset } from "./tables";
import { expr as lowerExpression } from "./eval";

const R_R10 = 10;
const R_R11 = 11;
const CONDITION_R_RAX = 0;

function nativeNodeEnv(table: AstTable, index: number): boolean {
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

// Compare process.env.NODE_ENV with a literal at native process entry. Linux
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
  for (const jump of mismatches) patchJump(jump, ctx.instructs.length, ctx);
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

export function resolveOperand(expr: ts.Expression, ctx: CompilerContext): Operand | undefined {
  if (expr.kind === SyntaxKind.NumericLiteral)
    return { imm: Number((expr as ts.NumericLiteral).text) };
  if (expr.kind === SyntaxKind.Identifier) {
    const reg = readNameId(readIntern(identifierText(expr as ts.Identifier), ctx), ctx);
    return reg !== undefined ? { reg } : undefined;
  }
  return undefined;
}

// Materialize an AST-table logical condition as 0 or 1 while preserving
// short-circuit evaluation. This is needed by compound conditions in selfhost.
type BooleanLoweringState = { falseJumps: number[]; doneJumps: number[] };

function emitConditionFalseJump(table: AstTable, index: number, ctx: CompilerContext): number | undefined {
  const condition = resolveCondition(table, ctx, index);
  if (!condition) return undefined;
  cmp(condition.left, condition.right, ctx);
  return jccFalse(condition.jcc, ctx);
}

function emitAndBranches(
  dest: number, table: AstTable, rightIndex: number, leftJcc: number,
  state: BooleanLoweringState, ctx: CompilerContext,
): boolean {
  state.falseJumps.push(jccFalse(leftJcc, ctx));
  const rightFalse = emitConditionFalseJump(table, rightIndex, ctx);
  if (rightFalse === undefined) return false;
  state.falseJumps.push(rightFalse);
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
  const rightFalse = emitConditionFalseJump(table, rightIndex, ctx);
  if (rightFalse === undefined) return false;
  state.falseJumps.push(rightFalse);
  movImm(dest, 1, ctx);
  state.doneJumps.push(jmp(ctx));
  return true;
}

function patchBooleanJumps(jumps: number[], target: number, ctx: CompilerContext): void {
  for (const jump of jumps) patchJump(jump, target, ctx);
}

function emitBooleanResult(dest: number, state: BooleanLoweringState, ctx: CompilerContext): void {
  const falseTarget = ctx.instructs.length;
  movImm(dest, 0, ctx);
  const end = ctx.instructs.length;
  patchBooleanJumps(state.falseJumps, falseTarget, ctx);
  patchBooleanJumps(state.doneJumps, end, ctx);
}

function astBooleanValue(dest: number, table: AstTable, index: number, ctx: CompilerContext): boolean {
  const left = resolveCondition(table, ctx, table.firstChildren[index]);
  if (!left) return false;
  cmp(left.left, left.right, ctx);
  const state: BooleanLoweringState = { falseJumps: [], doneJumps: [] };
  if (operatorText(table, index) === "&&") {
    if (!emitAndBranches(dest, table, table.nextSiblings[table.firstChildren[index]], left.jcc, state, ctx)) return false;
  } else if (!emitOrBranches(dest, table, table.nextSiblings[table.firstChildren[index]], left.jcc, state, ctx)) return false;
  emitBooleanResult(dest, state, ctx);
  return true;
}

// Resolve an `if` condition to a register/immediate comparison plus the
// conditional-jump opcode taken when that comparison is false.
export function resolveCondition(expr: ts.Expression | AstTable, ctx: CompilerContext, index = -1)
  : { left: Operand; right: Operand; jcc: number } | undefined {
  if (index >= 0) {
    const table = expr as AstTable;
    while (table.kinds[index] === SyntaxKind.ParenthesizedExpression)
      index = table.firstChildren[index];
    const kind = table.kinds[index];
    if (kind === SyntaxKind.PrefixUnaryExpression &&
        operatorText(table, index) === "!") {
      const condition = resolveCondition(table, ctx, table.firstChildren[index]);
      if (condition) return { ...condition, jcc: condition.jcc ^ 1 };
      // If the operand is a value expression rather than a comparison,
      // evaluate it and invert its truthiness test (do not evaluate `!` itself).
      if (!lowerExpression(R_R10, table, ctx, table.firstChildren[index])) return undefined;
      return { left: { reg: R_R10 }, right: { imm: 0 }, jcc: cmpJccFalse(CMP_NE) ^ 1 };
    }
    if (kind === SyntaxKind.BinaryExpression) {
      const left = table.firstChildren[index];
      const right = table.nextSiblings[left];
      const operator = operatorText(table, index);
      if (operator === "&&" || operator === "||") {
        if (!astBooleanValue(R_R10, table, index, ctx)) return undefined;
        return { left: { reg: R_R10 }, right: { imm: 0 }, jcc: cmpJccFalse(CMP_NE) };
      }
      const comparison = operator === "==" || operator === "===" ? CMP_EQ :
        operator === "!=" || operator === "!==" ? CMP_NE : undefined;
      if (comparison !== undefined &&
          (nativeNodeEnv(table, left) && compareNodeEnv(table, right, ctx) ||
           nativeNodeEnv(table, right) && compareNodeEnv(table, left, ctx)))
        return { left: { reg: CONDITION_R_RAX }, right: { imm: 1 }, jcc: cmpJccFalse(comparison) };
    }
    // console.debug({kind:syntaxKindName(kind)})
    if (kind !== SyntaxKind.BinaryExpression) {
      if (!lowerExpression(R_R10, table, ctx, index)) return undefined;
      return { left: { reg: R_R10 }, right: { imm: 0 }, jcc: cmpJccFalse(CMP_NE) };
    }
    const leftId = table.firstChildren[index];
    const rightId = table.nextSiblings[leftId];
    const operator = operatorText(table, index);
    const op = ({ "==": CMP_EQ, "===": CMP_EQ, "!=": CMP_NE, "!==": CMP_NE,
      "<": CMP_LT, "<=": CMP_LE, ">": CMP_GT, ">=": CMP_GE } as Record<string, CmpOp>)[operator];
    if (op === undefined) {
      if (!lowerExpression(R_R10, table, ctx, index)) return undefined;
      return { left: { reg: R_R10 }, right: { imm: 0 }, jcc: cmpJccFalse(CMP_NE) };
    }

    const indexedOperand = (operand: number, scratch: number): Operand | undefined => {
      switch (table.kinds[operand]) {
        case SyntaxKind.NumericLiteral:
          const value = Number(readUtf8(table.source, table.starts[operand], nodeLength(table, operand)).replace(/_/g, ''))
          if (Number.isSafeInteger(value) && value >= -0x80000000 && value <= 0x7fffffff) {
            return {imm: value}
          }
          // x86 cmp-immediate sign-extends imm32. Larger safe integers must
          // be materialized in a scratch register instead of being rejected.
          return lowerExpression(scratch, table, ctx, operand) ? { reg: scratch } : undefined;
        case SyntaxKind.identifier:
          const name =readUtf8(table.source, table.starts[operand], nodeLength(table, operand))
          const reg = readNameId(readIntern(name, ctx), ctx)
          if (reg !== undefined) return {reg}
        default:
          return lowerExpression(scratch, table, ctx, operand) ? {reg:scratch}:undefined
      }
      // if (table.kinds[operand] === SyntaxKind.NumericLiteral)
      //   return { imm: Number(readUtf8(table.source, table.starts[operand], nodeLength(table, operand))) };
      if (table.kinds[operand] === SyntaxKind.Identifier) {
        const name = readUtf8(table.source, table.starts[operand], nodeLength(table, operand));
        const reg = readNameId(readIntern(name, ctx), ctx);
        if (reg !== undefined) return { reg };
      }
      const kind = table.kinds[operand];
      if (kind !== SyntaxKind.StringLiteral && kind !== SyntaxKind.ParenthesizedExpression &&
          kind !== SyntaxKind.BinaryExpression)
        return undefined;
      return lowerExpression(scratch, table, ctx, operand) ? { reg: scratch } : undefined;
    };
    let left = indexedOperand(leftId, R_R10);
    let right = indexedOperand(rightId, R_R11);
    // console.debug({operator,op,left,R_R10,right,R_R11,
    //   kindleft:syntaxKindName(table.kinds[leftId]), kind_rgt:syntaxKindName(table.kinds[rightId])});
    if (!left || !right) return undefined;
    if ("imm" in left && "reg" in right) {
      [left, right] = [right, left];
      return { left, right, jcc: cmpJccFalse(swapCmp(op)) };
    }
    return "reg" in left ? { left, right, jcc: cmpJccFalse(op) } : undefined;
  }

  expr = expr as ts.Expression;
  if (expr.kind === SyntaxKind.BinaryExpression) {
    const logical = expr as ts.BinaryExpression;
    if (logical.operatorToken.kind === SyntaxKind.AmpersandAmpersandToken ||
        logical.operatorToken.kind === SyntaxKind.BarBarToken) {
      if (!booleanValue(R_R10, expr, ctx)) return undefined;
      return { left: { reg: R_R10 }, right: { imm: 0 }, jcc: cmpJccFalse(CMP_NE) };
    }
  }

  if (expr.kind !== SyntaxKind.BinaryExpression) {
    if (!lowerExpression(R_R10, expr, ctx)) return undefined;
    return { left: { reg: R_R10 }, right: { imm: 0 }, jcc: cmpJccFalse(CMP_NE) };
  }
  const be = expr as ts.BinaryExpression;

  let op = cmpOpOf(be.operatorToken.kind);
  if (op === undefined) return undefined;

  const missingLeft = isMissingObjectProperty(be.left, ctx);
  const missingRight = isMissingObjectProperty(be.right, ctx);
  if ((missingLeft && numericLiteral(be.right) !== undefined) ||
      (missingRight && numericLiteral(be.left) !== undefined)) {
    // An absent object property reads as undefined. Against a number every
    // comparison is false except loose/strict inequality; materialize that
    // boolean so the branch can be lowered without a misleading warning.
    movImm(R_R10, op === CMP_NE ? 1 : 0, ctx);
    return { left: { reg: R_R10 }, right: { imm: 0 }, jcc: cmpJccFalse(CMP_NE) };
  }

  let left = resolveOperand(be.left, ctx);
  let right = resolveOperand(be.right, ctx);

  // A `buf[i]` / `"abc"[i]` read has no register of its own; fold a constant-index
  // element read into a scratch register so it can still take part in a compare.
  if (!left && materializeComparisonSide(be.left, R_R10, ctx, expr)) left = { reg: R_R10 };
  if (!right && materializeComparisonSide(be.right, R_R11, ctx, expr)) right = { reg: R_R11 };
  if (!left || !right) return undefined;

  // `cmp` needs the register on the left; swapping operands flips the operator.
  if ("imm" in left && "reg" in right) {
    [left, right] = [right, left];
    op = swapCmp(op);
  }
  if (!("reg" in left)) return undefined;

  return { left, right, jcc: cmpJccFalse(op) };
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
  if (expr.kind === SyntaxKind.BinaryExpression) {
    const binary = expr as ts.BinaryExpression;
    const operator = binary.operatorToken.kind;
    if (operator === SyntaxKind.AmpersandAmpersandToken) {
      const left = resolveCondition(binary.left, ctx);
      if (!left) return false;
      cmp(left.left, left.right, ctx);
      const leftFalse = jccFalse(left.jcc, ctx);

      const right = resolveCondition(binary.right, ctx);
      if (!right) return false;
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
      if (!right) return false;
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
  if (!condition) return false;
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
    return lowerExpression(reg, expr, ctx);
  return false;
}
