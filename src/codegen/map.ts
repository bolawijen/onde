import type * as ts from "typescript";
import { SyntaxKind } from "../parser/syntax";
import type { AstTable } from "../parser/ast";
import { astText } from "./ast-text";
import type { CompilerContext } from "./context";
import { readIntern } from "../name";
import { nameValueRegister } from "./eval-storage";
import {
  addImm, cmp, cmpJccFalse, jccFalse, jmp, loadElem, loadElemIndexed, movImm, movReg,
  patchJump, popReg, pushReg, storeElem, storeElemIndexed,
} from "./control-flow";
import { CMP_EQ, CMP_LT } from "./ops";
import { exitProcess, mmap } from "./syscall";

const RAX = 0;
const RCX = 1;
const RDX = 2;
const R8 = 8;
const R9 = 9;
const R10 = 10;
const R11 = 11;

const MAP_CAPACITY = 1024;
const MAP_KEYS_OFFSET = 16;
const MAP_VALUES_OFFSET = MAP_KEYS_OFFSET + MAP_CAPACITY * 8;
const MAP_STATES_OFFSET = MAP_VALUES_OFFSET + MAP_CAPACITY * 8;
const MAP_BYTES = MAP_STATES_OFFSET + MAP_CAPACITY * 8;

type TableEvaluator = (dest: number, table: AstTable, ctx: CompilerContext, index: number) => boolean;
type ExpressionEvaluator = (dest: number, expression: ts.Expression, ctx: CompilerContext) => boolean;

function allocateMap(dest: number, ctx: CompilerContext): boolean {
  // Anonymous mmap storage is zero-filled: used=0, size=0, all slots empty.
  mmap(MAP_BYTES, dest, ctx);
  return true;
}

export function mapConstruction(
  dest: number, expression: ts.Expression | AstTable, ctx: CompilerContext, index = -1,
): boolean {
  if (index < 0) {
    const constructor = expression as ts.NewExpression;
    if (constructor.expression.kind !== SyntaxKind.Identifier) return false;
    const name = (constructor.expression as ts.Identifier).text;
    if (name !== "Map" && name !== "Set") return false;
    if (constructor.arguments && constructor.arguments.length > 0) return false;
    return allocateMap(dest, ctx);
  }

  const table = expression as AstTable;
  const first = table.firstChildren[index];
  const call = first !== -1 && table.kinds[first] === SyntaxKind.CallExpression ? first : -1;
  const callee = call === -1 ? first : table.firstChildren[call];
  if (callee === -1 || table.kinds[callee] !== SyntaxKind.Identifier) return false;
  const name = astText(table, callee);
  if (name !== "Map" && name !== "Set") return false;

  let argument = table.nextSiblings[callee];
  while (argument !== -1 &&
      (table.kinds[argument] === SyntaxKind.TypeReference ||
       table.kinds[argument] === SyntaxKind.TypeArgument)) {
    argument = table.nextSiblings[argument];
  }
  if (argument !== -1) return false;
  return allocateMap(dest, ctx);
}

type SearchResult = { foundJump: number };

function emitSearch(ctx: CompilerContext): SearchResult {
  // r8=map, r9=key, r11=index. Compare stored key words by identity/value.
  loadElem(RDX, R8, 0, 8, false, ctx);
  movImm(R11, 0, ctx);
  const loop = ctx.instructs.length;
  cmp({ reg: R11 }, { reg: RDX }, ctx);
  const exhausted = jccFalse(cmpJccFalse(CMP_LT), ctx);

  movReg(RCX, R8, ctx);
  addImm(RCX, MAP_STATES_OFFSET, ctx);
  loadElemIndexed(RAX, RCX, R11, 8, false, ctx);
  cmp({ reg: RAX }, { imm: 1 }, ctx);
  const skipInactive = jccFalse(cmpJccFalse(CMP_EQ), ctx);

  movReg(RCX, R8, ctx);
  addImm(RCX, MAP_KEYS_OFFSET, ctx);
  loadElemIndexed(RAX, RCX, R11, 8, false, ctx);
  cmp({ reg: RAX }, { reg: R9 }, ctx);
  const skipDifferentKey = jccFalse(cmpJccFalse(CMP_EQ), ctx);
  const foundJump = jmp(ctx);

  const next = ctx.instructs.length;
  patchJump(skipInactive, next, ctx);
  patchJump(skipDifferentKey, next, ctx);
  addImm(R11, 1, ctx);
  patchJump(jmp(ctx), loop, ctx);

  const miss = ctx.instructs.length;
  patchJump(exhausted, miss, ctx);
  return { foundJump };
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
  // At the miss label r11 equals the current used-slot count.
  cmp({ reg: R11 }, { imm: MAP_CAPACITY }, ctx);
  const overflow = jccFalse(cmpJccFalse(CMP_LT), ctx);

  storeAt(MAP_KEYS_OFFSET, R9, ctx);
  storeAt(MAP_VALUES_OFFSET, R10, ctx);
  movImm(RAX, 1, ctx);
  storeAt(MAP_STATES_OFFSET, RAX, ctx);

  movReg(RAX, R11, ctx);
  addImm(RAX, 1, ctx);
  storeElem(R8, 0, RAX, 8, ctx);
  loadElem(RAX, R8, 8, 8, false, ctx);
  addImm(RAX, 1, ctx);
  storeElem(R8, 8, RAX, 8, ctx);
  movReg(dest, R8, ctx);
  const appended = jmp(ctx);

  const fail = ctx.instructs.length;
  patchJump(overflow, fail, ctx);
  // Fail closed rather than writing past the mmap allocation.
  exitProcess(ctx, 1);
  patchJump(appended, ctx.instructs.length, ctx);
}

function emitMapOperation(dest: number, method: string, ctx: CompilerContext): void {
  if (method === "clear") {
    movImm(RAX, 0, ctx);
    storeElem(R8, 0, RAX, 8, ctx);
    storeElem(R8, 8, RAX, 8, ctx);
    movImm(dest, 0, ctx);
    return;
  }

  const search = emitSearch(ctx);
  if (method === "set" || method === "add") {
    emitAppend(dest, ctx);
    const found = ctx.instructs.length;
    patchJump(search.foundJump, found, ctx);
    storeAt(MAP_VALUES_OFFSET, R10, ctx);
    movReg(dest, R8, ctx);
    return;
  }

  // Missing keys produce undefined/false; the value representation for
  // undefined is zero in this compiler's native ABI.
  movImm(dest, 0, ctx);
  const missed = jmp(ctx);
  const found = ctx.instructs.length;
  patchJump(search.foundJump, found, ctx);
  if (method === "get") {
    loadAt(dest, MAP_VALUES_OFFSET, ctx);
  } else if (method === "has") {
    movImm(dest, 1, ctx);
  } else if (method === "delete") {
    movImm(RAX, 2, ctx);
    storeAt(MAP_STATES_OFFSET, RAX, ctx);
    loadElem(RAX, R8, 8, 8, false, ctx);
    addImm(RAX, -1, ctx);
    storeElem(R8, 8, RAX, 8, ctx);
    movImm(dest, 1, ctx);
  }
  patchJump(missed, ctx.instructs.length, ctx);
}

function mapMethod(method: string): boolean {
  return method === "get" || method === "set" || method === "has" ||
    method === "delete" || method === "clear" || method === "add";
}

function emitEvaluatedCall(
  dest: number, method: string, receiver: (reg: number) => boolean,
  args: readonly ((reg: number) => boolean)[], ctx: CompilerContext,
): boolean {
  if (!mapMethod(method)) return false;
  const expected = method === "clear" ? 0 : method === "set" ? 2 : 1;
  if (args.length !== expected) return false;

  if (!receiver(R8)) return false;
  pushReg(R8, ctx);
  if (expected > 0) {
    if (!args[0](R9)) { popReg(R8, ctx); return false; }
    pushReg(R9, ctx);
  }
  if (method === "set") {
    if (!args[1](R10)) { popReg(R9, ctx); popReg(R8, ctx); return false; }
    pushReg(R10, ctx);
  } else if (method === "add") {
    movReg(R10, R9, ctx);
    pushReg(R10, ctx);
  }

  if (method === "add" || method === "set") popReg(R10, ctx);
  if (expected > 0) popReg(R9, ctx);
  popReg(R8, ctx);
  emitMapOperation(dest, method, ctx);
  return true;
}

export function mapTableCall(
  dest: number, table: AstTable, callIndex: number, ctx: CompilerContext, evaluate: TableEvaluator,
): boolean | undefined {
  const callee = table.firstChildren[callIndex];
  if (callee === -1 || table.kinds[callee] !== SyntaxKind.PropertyAccessExpression) return undefined;
  const receiver = table.firstChildren[callee];
  const property = receiver === -1 ? -1 : table.nextSiblings[receiver];
  if (receiver === -1 || property === -1) return undefined;
  const method = astText(table, property);
  if (!mapMethod(method)) return undefined;

  const args: number[] = [];
  for (let arg = table.nextSiblings[callee]; arg !== -1; arg = table.nextSiblings[arg]) args.push(arg);
  return emitEvaluatedCall(
    dest, method,
    (reg) => evaluate(reg, table, ctx, receiver),
    args.map((arg) => (reg: number) => evaluate(reg, table, ctx, arg)),
    ctx,
  );
}

export function mapExpressionCall(
  dest: number, call: ts.CallExpression, ctx: CompilerContext, evaluate: ExpressionEvaluator,
): boolean | undefined {
  if (call.expression.kind !== SyntaxKind.PropertyAccessExpression) return undefined;
  const callee = call.expression as ts.PropertyAccessExpression;
  if (callee.expression.kind === SyntaxKind.SuperKeyword) return undefined;
  const method = (callee.name as ts.Identifier).text;
  if (!mapMethod(method)) return undefined;
  return emitEvaluatedCall(
    dest, method,
    (reg) => evaluate(reg, callee.expression, ctx),
    call.arguments.map((arg) => (reg: number) => evaluate(reg, arg, ctx)),
    ctx,
  );
}

export function mapTableSize(
  dest: number, table: AstTable, receiver: number, ctx: CompilerContext, evaluate: TableEvaluator,
): boolean {
  if (!evaluate(R8, table, ctx, receiver)) return false;
  loadElem(dest, R8, 8, 8, false, ctx);
  return true;
}

export function mapExpressionSize(
  dest: number, receiver: ts.Expression, ctx: CompilerContext,
): boolean {
  if (receiver.kind !== SyntaxKind.Identifier) return false;
  const id = readIntern((receiver as ts.Identifier).text, ctx);
  const reg = nameValueRegister(id, R8, ctx);
  if (reg === undefined) return false;
  if (reg !== R8) movReg(R8, reg, ctx);
  loadElem(dest, R8, 8, 8, false, ctx);
  return true;
}
