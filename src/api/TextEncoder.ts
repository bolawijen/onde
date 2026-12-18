import { AST_FLAG_OPTIONAL_ACCESS } from "../parser/ast";
import type { AstTable } from "../parser/ast";
import { SyntaxKind } from "../parser/syntax";
import type { CompilerContext } from "../codegen/context";
import { astTextEquals } from "../codegen/ast-text";
import { registerBufferById } from "../codegen/tables";
import {
  ARG_ARGV_INDEX, ARG_CSTRING_REGISTER, ARG_REGISTER, ARG_STRING,
  readArgCount, readArgKind, readArgValue, readArgString,
} from "../codegen/args";
import {
  addImm, cmp, cmpJccFalse, jccFalse, jmp, loadByteIndexed, movImm, movReg,
  patchJump, popReg, pushReg, storeElem, storeElemIndexed,
} from "../codegen/control-flow";
import { stringAddr } from "../codegen/tables";
import { bunArg } from "../codegen/calls";
import { CMP_LT, CMP_NE } from "../codegen/ops";
import { mmapRegister } from "../codegen/syscall";


function tableEncodeArgument(table: AstTable, callIndex: number): number | undefined {
  if (callIndex < 0 || table.kinds[callIndex] !== SyntaxKind.CallExpression) return undefined;
  const callee = table.firstChildren[callIndex];
  if (callee < 0 || table.kinds[callee] !== SyntaxKind.PropertyAccessExpression ||
      (table.flags[callee] & AST_FLAG_OPTIONAL_ACCESS) !== 0) return undefined;
  const receiver = table.firstChildren[callee];
  const property = receiver < 0 ? -1 : table.nextSiblings[receiver];
  if (receiver < 0 || property < 0 || astTextEquals(table, property, "encode") !== true ||
      table.kinds[receiver] !== SyntaxKind.NewExpression) return undefined;
  const first = table.firstChildren[receiver];
  const constructorCall = first >= 0 && table.kinds[first] === SyntaxKind.CallExpression ? first : -1;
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

export function registerTextEncoderResult(nameId: number, ctx: CompilerContext): void {
  if (nameId < 0) return;
  registerBufferById(nameId, 1, false, 0, ctx);
  ctx.arrayVars[nameId] = 1;
}

export function isTextEncoderEncodeCall(table: AstTable, callIndex: number): boolean {
  const argument = tableEncodeArgument(table, callIndex);
  return argument !== undefined && argument >= 0;
}

const RAX = 0, R8 = 8, R10 = 10, R11 = 11, BYTE_SCRATCH = 1;

function encodeCString(dest: number, source: number, ctx: CompilerContext): boolean {
  if (source === RAX || source === BYTE_SCRATCH || source === R10 || source === R11) return false;
  pushReg(source, ctx);
  movImm(R10, 0, ctx);
  const scan = ctx.instructs.length;
  loadByteIndexed(R11, source, R10, ctx);
  cmp({ reg: R11 }, { imm: 0 }, ctx);
  const scanned = jccFalse(cmpJccFalse(CMP_NE), ctx);
  addImm(R10, 1, ctx);
  patchJump(jmp(ctx), scan, ctx);
  patchJump(scanned, ctx.instructs.length, ctx);
  pushReg(R10, ctx);
  addImm(R10, 16, ctx);
  mmapRegister(R10, RAX, ctx);
  popReg(R10, ctx);
  popReg(source, ctx);
  storeElem(RAX, -8, R10, 8, ctx);
  addImm(RAX, 16, ctx);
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

export function encode(args: number, ctx: CompilerContext): number {
  if (readArgCount(args, ctx) !== 1)
    throw new TypeError("TextEncoder.encode accepts exactly one string");
  const kind = readArgKind(args, 0, ctx);
  const value = readArgValue(args, 0, ctx);
  let source: number;
  if (kind === ARG_STRING) {
    const text = readArgString(args, 0, ctx);
    if (text === undefined) throw new TypeError("TextEncoder.encode received an invalid string");
    stringAddr(R8, text, ctx);
    source = R8;
  } else if ((kind === ARG_CSTRING_REGISTER || kind === ARG_REGISTER) && value !== undefined) {
    source = value;
  } else if (kind === ARG_ARGV_INDEX && value !== undefined) {
    bunArg(R8, value, ctx);
    source = R8;
  } else {
    throw new TypeError("TextEncoder.encode requires a string literal or runtime string");
  }
  if (!encodeCString(RAX, source, ctx))
    throw new TypeError("TextEncoder.encode could not lower its input register");
  return RAX;
}

