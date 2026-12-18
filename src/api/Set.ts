import { identifierText } from "../parser/identifier";
import type * as ts from "typescript";
import { SyntaxKind } from "../parser/syntax";
import type { AstTable } from "../parser/ast";
import { astText } from "../codegen/ast-text";
import type { CompilerContext } from "../codegen/context";
import { readIntern } from "../name";
import { nameValueRegister } from "../codegen/eval-storage";
import {
  addImm, cmp, cmpByteIndexed, cmpJccFalse, jccFalse, jmp, loadByteIndexed, loadElem, loadElemIndexed, movImm, movReg,
  patchJump, popReg, pushReg, storeElem, storeElemIndexed,
} from "../codegen/control-flow";
import { CMP_EQ, CMP_LT, CMP_NE } from "../codegen/ops";
import { exitProcess, mmapPreservingRegisters } from "../codegen/syscall";
import { isStringValue } from "../codegen/eval-predicates";
import { evalString } from "../codegen/tables";

const RAX = 0;
const RCX = 1;
const RDX = 2;
const R8 = 8;
const R9 = 9;
const R10 = 10;
const R11 = 11;

const SET_CAPACITY = 1024;
const SET_KEYS_OFFSET = 16;
const SET_VALUES_OFFSET = SET_KEYS_OFFSET + SET_CAPACITY * 8;
const SET_STATES_OFFSET = SET_VALUES_OFFSET + SET_CAPACITY * 8;
const SET_BYTES = SET_STATES_OFFSET + SET_CAPACITY * 8;

type TableEvaluator = (dest: number, table: AstTable, ctx: CompilerContext, index: number) => boolean;
function isStringExpression(expression: ts.Expression, ctx: CompilerContext, depth = 0): boolean {
  if (depth > 64) return false;
  switch (expression.kind) {
    case SyntaxKind.StringLiteral:
    case SyntaxKind.NoSubstitutionTemplateLiteral:
    case SyntaxKind.TemplateExpression:
      return true;
    case SyntaxKind.ParenthesizedExpression:
    case SyntaxKind.AsExpression:
    case SyntaxKind.NonNullExpression:
    case SyntaxKind.SatisfiesExpression:
      return isStringExpression((expression as ts.ParenthesizedExpression | ts.AsExpression |
        ts.NonNullExpression | ts.SatisfiesExpression).expression, ctx, depth + 1);
    case SyntaxKind.Identifier: {
      const id = readIntern(identifierText(expression as ts.Identifier), ctx);
      return id >= 0 && (!!ctx.runtimeStringVars[id] || evalString(expression, ctx) !== null);
    }
    case SyntaxKind.BinaryExpression: {
      const binary = expression as ts.BinaryExpression;
      return binary.operatorToken.kind === SyntaxKind.PlusToken &&
        isStringExpression(binary.left, ctx, depth + 1) &&
        isStringExpression(binary.right, ctx, depth + 1);
    }
    default:
      return false;
  }
}

type ExpressionEvaluator = (dest: number, expression: ts.Expression, ctx: CompilerContext) => boolean;

function allocateSet(dest: number, ctx: CompilerContext): boolean {
  mmapPreservingRegisters(SET_BYTES, dest, ctx);
  return true;
}

export function setConstruction(
  dest: number, expression: ts.Expression | AstTable, ctx: CompilerContext, index = -1,
): boolean {
  if (index < 0) {
    const constructor = expression as ts.NewExpression;
    if (constructor.expression.kind !== SyntaxKind.Identifier) return false;
    const name = identifierText(constructor.expression as ts.Identifier);
    if (name !== "Set") return false;
    if (constructor.arguments && constructor.arguments.length > 0) return false;
    return allocateSet(dest, ctx);
  }

  const table = expression as AstTable;
  const first = table.firstChildren[index];
  const call = first !== -1 && table.kinds[first] === SyntaxKind.CallExpression ? first : -1;
  const callee = call === -1 ? first : table.firstChildren[call];
  if (callee === -1 || table.kinds[callee] !== SyntaxKind.Identifier) return false;
  const name = astText(table, callee);
  if (name !== "Set") return false;

  let argument = table.nextSiblings[callee];
  while (argument !== -1 &&
      (table.kinds[argument] === SyntaxKind.TypeReference ||
       table.kinds[argument] === SyntaxKind.TypeArgument)) {
    argument = table.nextSiblings[argument];
  }
  if (argument !== -1) return false;
  return allocateSet(dest, ctx);
}

function emitSearch(ctx: CompilerContext, stringKey = false): number {
  loadElem(RDX, R8, 0, 8, false, ctx);
  // Remember the first deleted slot so inserts can reuse tombstones.
  movImm(R10, -1, ctx);
  movImm(R11, 0, ctx);
  const loop = ctx.instructs.length;
  cmp({ reg: R11 }, { reg: RDX }, ctx);
  const exhausted = jccFalse(cmpJccFalse(CMP_LT), ctx);

  movReg(RCX, R8, ctx);
  addImm(RCX, SET_STATES_OFFSET, ctx);
  loadElemIndexed(RAX, RCX, R11, 8, false, ctx);
  cmp({ reg: RAX }, { imm: 1 }, ctx);
  const notActive = jccFalse(cmpJccFalse(CMP_EQ), ctx);

  movReg(RCX, R8, ctx);
  addImm(RCX, SET_KEYS_OFFSET, ctx);
  loadElemIndexed(RAX, RCX, R11, 8, false, ctx);
  let differentKey: number;
  let found: number;
  if (stringKey) {
    // String keys use value equality: compare UTF-8 bytes through the NUL.
    movReg(RCX, RAX, ctx);
    movImm(RAX, 0, ctx);
    const compareString = ctx.instructs.length;
    loadByteIndexed(RDX, RCX, RAX, ctx);
    cmpByteIndexed(R9, RAX, RDX, ctx);
    differentKey = jccFalse(cmpJccFalse(CMP_EQ), ctx);
    cmp({ reg: RDX }, { imm: 0 }, ctx);
    const stringEnd = jccFalse(cmpJccFalse(CMP_NE), ctx);
    addImm(RAX, 1, ctx);
    patchJump(jmp(ctx), compareString, ctx);
    const matched = ctx.instructs.length;
    found = jmp(ctx);
    patchJump(stringEnd, matched, ctx);
  } else {
    cmp({ reg: RAX }, { reg: R9 }, ctx);
    differentKey = jccFalse(cmpJccFalse(CMP_EQ), ctx);
    found = jmp(ctx);
  }

  const inactive = ctx.instructs.length;
  patchJump(notActive, inactive, ctx);
  // State 2 is a deleted slot; keep the first one for a later insertion.
  cmp({ reg: RAX }, { imm: 2 }, ctx);
  const notDeleted = jccFalse(cmpJccFalse(CMP_EQ), ctx);
  cmp({ reg: R10 }, { imm: -1 }, ctx);
  const alreadyRemembered = jccFalse(cmpJccFalse(CMP_EQ), ctx);
  movReg(R10, R11, ctx);
  patchJump(alreadyRemembered, ctx.instructs.length, ctx);

  const next = ctx.instructs.length;
  patchJump(differentKey, next, ctx);
  patchJump(notDeleted, next, ctx);
  if (stringKey) loadElem(RDX, R8, 0, 8, false, ctx);
  addImm(R11, 1, ctx);
  patchJump(jmp(ctx), loop, ctx);

  const end = ctx.instructs.length;
  patchJump(exhausted, end, ctx);
  cmp({ reg: R10 }, { imm: -1 }, ctx);
  const noDeletedSlot = jccFalse(cmpJccFalse(CMP_EQ), ctx);
  const selected = jmp(ctx);
  const deletedSlot = ctx.instructs.length;
  movReg(R11, R10, ctx);
  patchJump(noDeletedSlot, deletedSlot, ctx);
  patchJump(selected, ctx.instructs.length, ctx);
  return found;
}

function storeAt(baseOffset: number, valueReg: number, ctx: CompilerContext): void {
  movReg(RCX, R8, ctx);
  addImm(RCX, baseOffset, ctx);
  storeElemIndexed(RCX, R11, valueReg, 8, ctx);
}

function loadAt(dest: number, baseOffset: number, ctx: CompilerContext): void {
  movReg(RCX, R8, ctx);
  addImm(RCX, baseOffset, ctx);
  loadElemIndexed(dest, RCX, R11, 8, false, ctx);
}

function emitAppend(dest: number, ctx: CompilerContext): void {
  cmp({ reg: R11 }, { imm: SET_CAPACITY }, ctx);
  const overflow = jccFalse(cmpJccFalse(CMP_LT), ctx);
  storeAt(SET_KEYS_OFFSET, R9, ctx);
  storeAt(SET_VALUES_OFFSET, R10, ctx);
  movImm(RAX, 1, ctx);
  storeAt(SET_STATES_OFFSET, RAX, ctx);

  // Advance the high-water mark only when appending past its end.
  loadElem(RDX, R8, 0, 8, false, ctx);
  cmp({ reg: R11 }, { reg: RDX }, ctx);
  const reused = jccFalse(cmpJccFalse(CMP_EQ), ctx);
  movReg(RAX, R11, ctx);
  addImm(RAX, 1, ctx);
  storeElem(R8, 0, RAX, 8, ctx);
  patchJump(reused, ctx.instructs.length, ctx);
  loadElem(RAX, R8, 8, 8, false, ctx);
  addImm(RAX, 1, ctx);
  storeElem(R8, 8, RAX, 8, ctx);
  movReg(dest, R8, ctx);
  const appended = jmp(ctx);

  patchJump(overflow, ctx.instructs.length, ctx);
  exitProcess(ctx, 1);
  patchJump(appended, ctx.instructs.length, ctx);
}

function emitMapOperation(dest: number, method: string, ctx: CompilerContext, stringKey = false): void {
  if (method === "clear") {
    movImm(RAX, 0, ctx);
    storeElem(R8, 0, RAX, 8, ctx);
    storeElem(R8, 8, RAX, 8, ctx);
    movImm(dest, 0, ctx);
    return;
  }

  if (method === "set" || method === "add") pushReg(R10, ctx);
  const found = emitSearch(ctx, stringKey);
  if (method === "set" || method === "add") popReg(R10, ctx);
  if (method === "set" || method === "add") {
    emitAppend(dest, ctx);
    patchJump(found, ctx.instructs.length, ctx);
    storeAt(SET_VALUES_OFFSET, R10, ctx);
    movReg(dest, R8, ctx);
    return;
  }

  movImm(dest, 0, ctx);
  const missed = jmp(ctx);
  patchJump(found, ctx.instructs.length, ctx);
  if (method === "get") loadAt(dest, SET_VALUES_OFFSET, ctx);
  else if (method === "has") movImm(dest, 1, ctx);
  else if (method === "delete") {
    movImm(RAX, 2, ctx);
    storeAt(SET_STATES_OFFSET, RAX, ctx);
    loadElem(RAX, R8, 8, 8, false, ctx);
    addImm(RAX, -1, ctx);
    storeElem(R8, 8, RAX, 8, ctx);
    movImm(dest, 1, ctx);
  }
  patchJump(missed, ctx.instructs.length, ctx);
}

function expectedArguments(method: string): number {
  if (method === "clear") return 0;
  if (method === "set") return 2;
  if (method === "get" || method === "has" || method === "delete" || method === "add") return 1;
  return -1;
}

export function setTableCall(
  dest: number, table: AstTable, callIndex: number, ctx: CompilerContext, evaluate: TableEvaluator,
): boolean | undefined {
  const callee = table.firstChildren[callIndex];
  if (callee === -1 || table.kinds[callee] !== SyntaxKind.PropertyAccessExpression) return undefined;
  const receiver = table.firstChildren[callee];
  const property = receiver === -1 ? -1 : table.nextSiblings[receiver];
  if (receiver === -1 || property === -1) return undefined;
  const method = astText(table, property);
  const expected = expectedArguments(method);
  if (expected === -1 || method === "get" || method === "set") return undefined;

  const firstArg = table.nextSiblings[callee];
  const secondArg = firstArg === -1 ? -1 : table.nextSiblings[firstArg];
  if (expected === 0 ? firstArg !== -1 :
      expected === 1 ? firstArg === -1 || secondArg !== -1 :
      firstArg === -1 || secondArg === -1 || table.nextSiblings[secondArg] !== -1) return false;

  const stringKey = firstArg !== -1 && isStringValue(table, firstArg, ctx);
  if (!evaluate(R8, table, ctx, receiver)) return false;
  pushReg(R8, ctx);
  if (firstArg !== -1) {
    if (!evaluate(R9, table, ctx, firstArg)) { popReg(R8, ctx); return false; }
    pushReg(R9, ctx);
  }
  if (method === "set") {
    if (!evaluate(R10, table, ctx, secondArg)) { popReg(R9, ctx); popReg(R8, ctx); return false; }
    pushReg(R10, ctx);
  } else if (method === "add") {
    movReg(R10, R9, ctx);
    pushReg(R10, ctx);
  }

  if (method === "set" || method === "add") popReg(R10, ctx);
  if (firstArg !== -1) popReg(R9, ctx);
  popReg(R8, ctx);
  emitMapOperation(dest, method, ctx, stringKey);
  return true;
}

export function setExpressionCall(
  dest: number, call: ts.CallExpression, ctx: CompilerContext, evaluate: ExpressionEvaluator,
): boolean | undefined {
  if (call.expression.kind !== SyntaxKind.PropertyAccessExpression) return undefined;
  const callee = call.expression as ts.PropertyAccessExpression;
  const method = identifierText(callee.name as ts.Identifier);
  const expected = expectedArguments(method);
  if (expected === -1 || method === "get" || method === "set") return undefined;
  if ((call.arguments?.length ?? 0) !== expected) return false;

  const stringKey = expected > 0 && isStringExpression(call.arguments[0], ctx);
  if (!evaluate(R8, callee.expression, ctx)) return false;
  pushReg(R8, ctx);
  if (expected > 0) {
    if (!evaluate(R9, call.arguments[0], ctx)) { popReg(R8, ctx); return false; }
    pushReg(R9, ctx);
  }
  if (method === "set") {
    if (!evaluate(R10, call.arguments[1], ctx)) { popReg(R9, ctx); popReg(R8, ctx); return false; }
    pushReg(R10, ctx);
  } else if (method === "add") {
    movReg(R10, R9, ctx);
    pushReg(R10, ctx);
  }

  if (method === "set" || method === "add") popReg(R10, ctx);
  if (expected > 0) popReg(R9, ctx);
  popReg(R8, ctx);
  emitMapOperation(dest, method, ctx, stringKey);
  return true;
}

export function setTableSize(
  dest: number, table: AstTable, receiver: number, ctx: CompilerContext, evaluate: TableEvaluator,
): boolean {
  if (!evaluate(R8, table, ctx, receiver)) return false;
  loadElem(dest, R8, 8, 8, false, ctx);
  return true;
}

export function setExpressionSize(
  dest: number, receiver: ts.Expression, ctx: CompilerContext,
): boolean {
  if (receiver.kind !== SyntaxKind.Identifier) return false;
  const id = readIntern(identifierText(receiver as ts.Identifier), ctx);
  const reg = nameValueRegister(id, R8, ctx);
  if (reg === undefined) return false;
  if (reg !== R8) movReg(R8, reg, ctx);
  loadElem(dest, R8, 8, 8, false, ctx);
  return true;
}
