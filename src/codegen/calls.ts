import type * as ts from "typescript";
import { SyntaxKind } from "../parser/syntax";
import { identifierText } from "../parser/identifier";
import type { CompilerContext } from "./context";
import { namespaceFunction } from "./context";
import { NAME_VAR_COUNT, nameVarRegister, readIntern, readNameLocation, readNumericConstant, writeIntern } from "../name";
import {
  ARG_ARGV_INDEX, ARG_ARRAY, ARG_OBJECT, ARG_BYTE_BUFFER, ARG_TYPED_BUFFER, ARG_CSTRING_REGISTER, ARG_FLOAT_REGISTER, ARG_LIST, ARG_NUMBER, ARG_REGISTER, ARG_STRING, readU32, writeU32, writeArg, writeArgList,
} from "./args";
import { resolveMember } from "../plugin";
import {
  cmpJccFalse, addImm, addReg, call, cmp, cvtsi2sd, divMod, imulImm,
  imulReg, jccFalse, jmp, load, loadByte, loadByteIndexed, loadElem,
  loadElemIndexed, movImm, movFloatImm, movQRegFromXmm, movQXmmFromReg,
  movReg, neg, popReg, pushReg, storeElem, storeElemImm, storeElemIndexed,
  subImm, subReg, patchJump, ucomisd,
} from "./control-flow";
import type { Operand } from "./control-flow";
import { BinOp, CmpOp, binOpOf, cmpOpOf, compoundOpOf, swapCmp } from "./ops";
import {
  allocArray, allocBlob, allocObject, blobCall, dataAddr, stringAddr,
  evalString, getBlob, getBuffer, blobLength, blobType, bufferLength, bufferSigned,
  bufferSize, numericLiteral, objectPropertyOffset,
} from "./tables";
import { allocTypedArray } from "./bytes";
import { ARG_REG_COUNT, argRegister, funcIndex, funcIndexById, readNameArg, recordCall } from "./functions";
import { readNameLocation } from "../name";
import { loadNameLocation } from "./local-storage";
import { warnUnsupported } from "../diagnostic";
import { maxExpressions, maxTableExpressions } from "../plugins/math";
import { isIntegerExpression } from "./eval-integers";
import { cStringEndsWith, cStringIncludes, cStringStartsWith, stringEndsWith, stringIncludes } from "./string";
import type { AstTable } from "../parser/ast";
import { astText } from "./ast-text";
import { operatorText } from "../parser/ast";

type Exprter = (dest: number, expr: ts.Expression, ctx: CompilerContext) => boolean;
type TableExpressionEvaluator = (dest: number, table: AstTable, ctx: CompilerContext, index: number) => boolean;

const CALL_CALL_R_RAX = 0;
const CALL_R_R10 = 10;
const CALL_R_R11 = 11;

function declaresFunction(table: AstTable, name: string): boolean {
  for (let statement = table.firstChildren[0]; statement !== -1; statement = table.nextSiblings[statement]) {
    if (table.kinds[statement] !== SyntaxKind.FunctionDeclaration) continue;
    const nameNode = table.firstChildren[statement];
    if (nameNode !== -1 && astText(table, nameNode) === name) return true;
  }
  return false;
}

export function tableTypeof(table: AstTable, index: number, ctx: CompilerContext): string | undefined {
  const kind = table.kinds[index];
  if (kind === SyntaxKind.ParenthesizedExpression)
    return tableTypeof(table, table.firstChildren[index], ctx);
  if (kind === SyntaxKind.StringLiteral || kind === SyntaxKind.NoSubstitutionTemplateLiteral ||
      kind === SyntaxKind.TemplateExpression) return "string";
  if (kind === SyntaxKind.NumericLiteral) return "number";
  if (kind === SyntaxKind.BigIntLiteral) return "bigint";
  if (kind === SyntaxKind.RegularExpressionLiteral) return "object";
  if (kind === SyntaxKind.TrueKeyword || kind === SyntaxKind.FalseKeyword) return "boolean";
  if (kind === SyntaxKind.NullKeyword || kind === SyntaxKind.ArrayLiteralExpression ||
      kind === SyntaxKind.ObjectLiteralExpression) return "object";
  if (kind === SyntaxKind.CallExpression) return "number";
  if (kind === SyntaxKind.FunctionExpression || kind === SyntaxKind.ArrowFunction) return "function";
  if (kind === SyntaxKind.DeleteExpression) return "boolean";
  if (kind === SyntaxKind.TypeOfExpression) return "string";
  if (kind === SyntaxKind.VoidExpression) return "undefined";
  if (kind === SyntaxKind.ConditionalExpression) {
    const condition = table.firstChildren[index];
    const whenTrue = table.nextSiblings[condition];
    const whenFalse = table.nextSiblings[whenTrue];
    let test = condition;
    while (table.kinds[test] === SyntaxKind.ParenthesizedExpression)
      test = table.firstChildren[test];
    const testKind = table.kinds[test];
    const testText = astText(table, test);
    const knownTruthy = testKind === SyntaxKind.TrueKeyword ||
      ((testKind === SyntaxKind.StringLiteral || testKind === SyntaxKind.NoSubstitutionTemplateLiteral) &&
       testText.length > 2) ||
      (testKind === SyntaxKind.NumericLiteral && Number(testText.replaceAll("_", "")) !== 0);
    const knownFalsy = testKind === SyntaxKind.FalseKeyword || testKind === SyntaxKind.NullKeyword ||
      ((testKind === SyntaxKind.StringLiteral || testKind === SyntaxKind.NoSubstitutionTemplateLiteral) &&
       testText.length === 2) ||
      (testKind === SyntaxKind.NumericLiteral && Number(testText.replaceAll("_", "")) === 0);
    if (knownTruthy) return tableTypeof(table, whenTrue, ctx);
    if (knownFalsy) return tableTypeof(table, whenFalse, ctx);
    const trueType = tableTypeof(table, whenTrue, ctx);
    const falseType = tableTypeof(table, whenFalse, ctx);
    return trueType !== undefined && trueType === falseType ? trueType : undefined;
  }
  if (kind === SyntaxKind.BinaryExpression) {
    const operator = operatorText(table, index);
    if (operator === "==" || operator === "===" || operator === "!=" || operator === "!==" ||
        operator === "<" || operator === "<=" || operator === ">" || operator === ">=") return "boolean";
    if (operator === "&&" || operator === "||") {
      const left = table.firstChildren[index];
      const right = table.nextSiblings[left];
      const leftKind = table.kinds[left];
      const leftText = astText(table, left);
      const leftTruthy = leftKind === SyntaxKind.TrueKeyword ||
        (leftKind === SyntaxKind.StringLiteral && leftText.length > 0) ||
        (leftKind === SyntaxKind.NumericLiteral && Number(leftText.replaceAll("_", "")) !== 0);
      const leftFalsy = leftKind === SyntaxKind.FalseKeyword || leftKind === SyntaxKind.NullKeyword ||
        (leftKind === SyntaxKind.StringLiteral && leftText.length === 0) ||
        (leftKind === SyntaxKind.NumericLiteral && Number(leftText.replaceAll("_", "")) === 0);
      if (operator === "&&" && leftTruthy) return tableTypeof(table, right, ctx);
      if (operator === "&&" && leftFalsy) return tableTypeof(table, left, ctx);
      if (operator === "||" && leftTruthy) return tableTypeof(table, left, ctx);
      if (operator === "||" && leftFalsy) return tableTypeof(table, right, ctx);
      return undefined;
    }
    if (operator === "+" &&
        (tableTypeof(table, table.firstChildren[index], ctx) === "string" ||
         tableTypeof(table, table.nextSiblings[table.firstChildren[index]], ctx) === "string"))
      return "string";
    return "number";
  }
  if (kind === SyntaxKind.PrefixUnaryExpression)
    return operatorText(table, index) === "!" ? "boolean" : "number";
  if (kind === SyntaxKind.Identifier) {
    const name = astText(table, index);
    if (name === "undefined") return "undefined";
    if (name === "NaN" || name === "Infinity") return "number";
    if (name === "console" || name === "process" || name === "Bun") return "object";
    if (declaresFunction(table, name) || funcIndex(name, ctx) !== -1) return "function";
    const id = readIntern(name, ctx);
    if (id !== -1 && (ctx.runtimeStringVars[id] ||
        (readU32(ctx.stringVals, id) !== undefined && readU32(ctx.stringVals, id) !== 0)))
      return "string";
    if (id !== -1 && (ctx.objectLayouts[id] !== undefined || ctx.bufferSizes[id] !== undefined))
      return "object";
    if (readNameLocation(id, ctx) !== undefined) return "number";
  }
  return undefined;
}

function writeTypeofArg(list: number, argIndex: number, table: AstTable, index: number, ctx: CompilerContext): boolean {
  const type = tableTypeof(table, table.firstChildren[index], ctx);
  if (type === undefined) return false;
  writeArg(list, argIndex, ARG_STRING, writeIntern(type, ctx), ctx);
  return true;
}

function writeNumberArg(list: number, argIndex: number, text: string, ctx: CompilerContext): boolean {
  const value = Number(text.replaceAll("_", ""));
  if (!Number.isFinite(value)) return false;
  writeArg(list, argIndex, ARG_NUMBER, value, ctx);
  return true;
}

function writeIdentifierConstantArg(list: number, argIndex: number, id: number, ctx: CompilerContext): boolean {
  const constant = readNumericConstant(id, ctx);
  if (constant === undefined) return false;
  writeArg(list, argIndex, ARG_NUMBER, constant, ctx);
  return true;
}

function writeIdentifierObjectArg(list: number, argIndex: number, id: number, ctx: CompilerContext): boolean {
  if (id < 0 || ctx.objectLayouts[id] === undefined) return false;
  writeArg(list, argIndex, ARG_OBJECT, id, ctx);
  return true;
}

function writeIdentifierArrayArg(list: number, argIndex: number, id: number, ctx: CompilerContext): boolean {
  if (id < 0 || ctx.arrayVars[id] !== 1 || ctx.bufferLengths[id] === undefined) return false;
  writeArg(list, argIndex, ARG_ARRAY, id, ctx);
  return true;
}

function writeIdentifierBufferArg(list: number, argIndex: number, text: string, ctx: CompilerContext): boolean {
  const buffer = getBuffer(text, ctx);
  if (buffer === -1) return false;
  const size = bufferSize(buffer, ctx);
  if (size === 1) writeArg(list, argIndex, ARG_BYTE_BUFFER, buffer, ctx);
  else writeArg(list, argIndex, ARG_TYPED_BUFFER, buffer, ctx);
  return true;
}

function writeIdentifierRuntimeStringArg(
  list: number, argIndex: number, text: string, id: number, ctx: CompilerContext,
): boolean {
  if (id === -1 || !ctx.runtimeStringVars[id]) return false;
  const reg = readNameArg(text, ctx);
  if (reg === undefined) return false;
  writeArg(list, argIndex, ARG_CSTRING_REGISTER, reg, ctx);
  return true;
}

function writeIdentifierStringArg(list: number, argIndex: number, id: number, ctx: CompilerContext): boolean {
  const stored = id === -1 ? undefined : readU32(ctx.stringVals, id);
  if (stored === undefined || stored === 0) return false;
  writeArg(list, argIndex, ARG_STRING, stored - 1, ctx);
  return true;
}

function writeIdentifierRegisterArg(
  list: number, argIndex: number, text: string, id: number, ctx: CompilerContext,
  savedRegisters: number[],
): boolean {
  const reg = readNameArg(text, ctx);
  if (reg !== undefined) {
    writeArg(list, argIndex, ctx.floatVars[id] ? ARG_FLOAT_REGISTER : ARG_REGISTER, reg, ctx);
    return true;
  }
  const location = readNameLocation(id, ctx);
  if (!location || savedRegisters.length >= NAME_VAR_COUNT - 1) return false;
  if (location.kind === "global" && location.register !== undefined) {
    writeArg(list, argIndex, ctx.floatVars[id] ? ARG_FLOAT_REGISTER : ARG_REGISTER, location.register, ctx);
    return true;
  }
  const scratch = nameVarRegister(savedRegisters.length);
  pushReg(scratch, ctx);
  savedRegisters.push(scratch);
  loadNameLocation(scratch, location, ctx.functionFrame ?? undefined, ctx);
  writeArg(list, argIndex, ctx.floatVars[id] ? ARG_FLOAT_REGISTER : ARG_REGISTER, scratch, ctx);
  return true;
}

function writeIdentifierArg(
  list: number, argIndex: number, text: string, ctx: CompilerContext, savedRegisters: number[],
): boolean {
  const id = readIntern(text, ctx);
  if (writeIdentifierConstantArg(list, argIndex, id, ctx)) return true;
  if (writeIdentifierArrayArg(list, argIndex, id, ctx)) return true;
  if (writeIdentifierObjectArg(list, argIndex, id, ctx)) return true;
  if (writeIdentifierBufferArg(list, argIndex, text, ctx)) return true;
  if (writeIdentifierRuntimeStringArg(list, argIndex, text, id, ctx)) return true;
  if (writeIdentifierStringArg(list, argIndex, id, ctx)) return true;
  return writeIdentifierRegisterArg(list, argIndex, text, id, ctx, savedRegisters);
}

function siblingCount(table: AstTable, node: number): number {
  let count = 0;
  for (let child = node; child !== -1; child = table.nextSiblings[child]) count++;
  return count;
}

function tableArgvIndex(table: AstTable, index: number): number | undefined {
  const base = table.firstChildren[index];
  if (table.kinds[base] !== SyntaxKind.PropertyAccessExpression ||
      astText(table, table.firstChildren[base]) !== "Bun" ||
      astText(table, table.nextSiblings[table.firstChildren[base]]) !== "argv" ||
      table.kinds[table.nextSiblings[base]] !== SyntaxKind.NumericLiteral) return undefined;
  const argvIndex = Number(astText(table, table.nextSiblings[base]));
  return Number.isSafeInteger(argvIndex) && argvIndex >= 2 ? argvIndex : undefined;
}

function countArrayElements(table: AstTable, index: number): number {
  let count = 0;
  for (let el = table.firstChildren[index]; el !== -1; el = table.nextSiblings[el]) count++;
  return count;
}

function writeArrayElements(childList: number, table: AstTable, index: number, ctx: CompilerContext): boolean {
  let i = 0;
  for (let el = table.firstChildren[index]; el !== -1; el = table.nextSiblings[el]) {
    if (!writeSourceArg(childList, i, table, el, ctx)) return false;
    i++;
  }
  return true;
}

function writeArrayArg(list: number, argIndex: number, table: AstTable, index: number, ctx: CompilerContext): boolean {
  const childList = writeArgList(countArrayElements(table, index), ctx);
  if (!writeArrayElements(childList, table, index, ctx)) return false;
  writeArg(list, argIndex, ARG_LIST, childList, ctx);
  return true;
}

function writeSourceArgv(list: number, argIndex: number, table: AstTable, index: number, ctx: CompilerContext): boolean {
  const argvIndex = tableArgvIndex(table, index);
  if (argvIndex === undefined) return false;
  writeArg(list, argIndex, ARG_ARGV_INDEX, argvIndex, ctx);
  return true;
}

type SourceCallArguments = { list: number; savedRegisters: number[] };

function writeSourceArg(
  list: number, argIndex: number, table: AstTable, index: number, ctx: CompilerContext,
  savedRegisters: number[],
  evaluate: TableExpressionEvaluator,
): boolean {
  if (table.kinds[index] === SyntaxKind.TypeOfExpression) return writeTypeofArg(list, argIndex, table, index, ctx);
  if (table.kinds[index] === SyntaxKind.StringLiteral) {
    writeArg(list, argIndex, ARG_STRING, writeIntern(astText(table, index).slice(1, -1), ctx), ctx);
    return true;
  }
  if (table.kinds[index] === SyntaxKind.NumericLiteral) return writeNumberArg(list, argIndex, astText(table, index), ctx);
  if (table.kinds[index] === SyntaxKind.Identifier) {
    const name = astText(table, index);
    if (writeIdentifierArg(list, argIndex, name, ctx, savedRegisters)) return true;
    const id = readIntern(name, ctx);
    const location = readNameLocation(id, ctx);
    if (!location || savedRegisters.length >= ARG_REG_COUNT) return false;
    const register = nameVarRegister(savedRegisters.length);
    pushReg(register, ctx);
    savedRegisters.push(register);
    loadNameLocation(register, location, ctx.functionFrame ?? undefined, ctx);
    writeArg(list, argIndex, ARG_REGISTER, register, ctx);
    return true;
  }
  if (table.kinds[index] === SyntaxKind.ElementAccessExpression) return writeSourceArgv(list, argIndex, table, index, ctx);
  if (table.kinds[index] === SyntaxKind.ArrayLiteralExpression) return writeArrayArg(list, argIndex, table, index, ctx);
  if ((table.kinds[index] === SyntaxKind.ConditionalExpression ||
       table.kinds[index] === SyntaxKind.CallExpression ||
       table.kinds[index] === SyntaxKind.BinaryExpression ||
       table.kinds[index] === SyntaxKind.PrefixUnaryExpression) &&
      savedRegisters.length < NAME_VAR_COUNT - 1) {
    const register = nameVarRegister(savedRegisters.length);
    pushReg(register, ctx);
    savedRegisters.push(register);
    if (!evaluate(register, table, ctx, index)) {
      savedRegisters.pop();
      popReg(register, ctx);
      return false;
    }
    writeArg(list, argIndex, ARG_REGISTER, register, ctx);
    return true;
  }
  return false;
}

function buildSourceCallArguments(
  table: AstTable, callee: number, ctx: CompilerContext, evaluate: TableExpressionEvaluator,
): SourceCallArguments {
  const args = writeArgList(siblingCount(table, table.nextSiblings[callee]), ctx);
  const savedRegisters: number[] = [];
  let argIndex = 0;
  for (let arg = table.nextSiblings[callee]; arg !== -1; arg = table.nextSiblings[arg]) {
    if (!writeSourceArg(args, argIndex, table, arg, ctx, savedRegisters, evaluate)) {
      for (let i = savedRegisters.length - 1; i >= 0; i--) popReg(savedRegisters[i], ctx);
      throw new Error(`source call argument at byte ${table.starts[arg]} (kind ${table.kinds[arg]}, text "${astText(table, arg)}") cannot be lowered`);
    }
    argIndex++;
  }
  return { list: args, savedRegisters };
}

type SourceCallEmitter = (args: number, ctx: CompilerContext) => any;
type SourceCallResolution = { name: string; member: SourceCallEmitter | undefined };

function resolveSourceCall(sourceTable: AstTable, callee: number, ctx: CompilerContext): SourceCallResolution | undefined {
  if (sourceTable.kinds[callee] === SyntaxKind.PropertyAccessExpression) {
    const receiver = sourceTable.firstChildren[callee];
    if (sourceTable.kinds[receiver] !== SyntaxKind.Identifier) {
      ctx.warnings.push(`plugin call receiver at byte ${sourceTable.starts[receiver]} is not an identifier`);
      return undefined;
    }
    const property = sourceTable.nextSiblings[receiver];
    if (resolveNamespaceFunction(sourceTable, receiver, property, ctx) !== -1) return undefined;
    const name = `${astText(sourceTable, receiver)}.${astText(sourceTable, property)}`;
    const member = ctx.imports.includes(readIntern(name, ctx))
      ? ctx.builtins[readIntern(name, ctx)] as SourceCallEmitter | undefined
      : resolveMember(astText(sourceTable, receiver), astText(sourceTable, property), ctx);
    return { name, member };
  }
  if (sourceTable.kinds[callee] === SyntaxKind.Identifier) {
    const name = astText(sourceTable, callee);
    if (funcIndex(name, ctx) !== -1) return undefined;
    const id = readIntern(name, ctx);
    if (id === -1 || !ctx.imports.includes(id)) {
      ctx.warnings.push(`plugin function "${name}" is not registered as an import`);
      return undefined;
    }
    return { name, member: ctx.builtins[id] as SourceCallEmitter | undefined };
  }
  ctx.warnings.push(`plugin call callee at byte ${sourceTable.starts[callee]} (kind ${sourceTable.kinds[callee]}) is not supported`);
  return undefined;
}

function invokeSourceMember(
  table: AstTable, callee: number, ctx: CompilerContext,
  resolved: SourceCallResolution,
  evaluate: TableExpressionEvaluator,
): void {
  const built = buildSourceCallArguments(table, callee, ctx, evaluate);
  try {
    ctx.sourceCallResult = resolved.member!(built.list, ctx);
  } catch (error) {
    const reason = error instanceof Error ? error.message : String(error);
    ctx.warnings.push(`source API ${resolved.name}() could not be lowered: ${reason}`);
    if (ctx.deferPluginErrors) ctx.pluginErrors.push(`${resolved.name}: ${reason}`);
    else throw error;
  } finally {
    for (let i = built.savedRegisters.length - 1; i >= 0; i--)
      popReg(built.savedRegisters[i], ctx);
  }
}

function pluginCall(
  dest: number, table: AstTable, callee: number, ctx: CompilerContext, statement: boolean,
  evaluate: TableExpressionEvaluator,
): boolean {
  const resolved = resolveSourceCall(table, callee, ctx);
  if (!resolved) return false;
  if (!resolved.member) {
    ctx.warnings.push(`plugin function "${resolved.name}" has no registered emitter`);
    return false;
  }
  ctx.sourceCallResult = undefined;
  invokeSourceMember(table, callee, ctx, resolved, evaluate);
  if (typeof ctx.sourceCallResult === "number" && ctx.sourceCallResult !== dest)
    movReg(dest, ctx.sourceCallResult, ctx);
  return typeof ctx.sourceCallResult === "number" || statement;
}

// Lower a source AST call through the same registered plugin emitters as the
// TypeScript frontend. The call's callee and arguments stay as row indexes.
function stringStartsWith(dest: number, table: AstTable, callIndex: number, ctx: CompilerContext): boolean {
  const callee = table.firstChildren[callIndex];
  if (callee === -1 || table.kinds[callee] !== SyntaxKind.PropertyAccessExpression) return false;
  const receiver = table.firstChildren[callee];
  const property = receiver === -1 ? -1 : table.nextSiblings[receiver];
  if (receiver === -1 || property === -1 || astText(table, property) !== "startsWith") return false;
  const argument = table.nextSiblings[callee];
  if (argument === -1 || table.nextSiblings[argument] !== -1 ||
      (table.kinds[argument] !== SyntaxKind.StringLiteral &&
       table.kinds[argument] !== SyntaxKind.NoSubstitutionTemplateLiteral)) return false;
  if (table.kinds[receiver] !== SyntaxKind.Identifier) return false;

  const name = astText(table, receiver);
  const id = readIntern(name, ctx);
  if (id === -1) return false;
  const location = readNameLocation(id, ctx);
  if (!location) return false;

  const base = location.kind === "global" && location.register !== undefined
    ? location.register : CALL_CALL_R_RAX;
  if (!(location.kind === "global" && location.register !== undefined))
    loadNameLocation(base, location, ctx.functionFrame ?? undefined, ctx);

  const source = astText(table, argument);
  const prefix = source.slice(1, -1);
  return cStringStartsWith(dest, base, prefix, ctx);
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
  if (receiver === -1 || property === -1 || astText(table, receiver) !== "Number") return false;
  const method = astText(table, property);
  if (method !== "isSafeInteger" && method !== "isInteger" && method !== "isFinite") return false;
  const argument = table.nextSiblings[callee];
  if (argument === -1 || table.nextSiblings[argument] !== -1) return false;

  let constant: number | undefined;
  let valueId = -1;
  let valueRegister = dest === 10 ? 11 : 10;
  let isFloat = false;
  if (table.kinds[argument] === SyntaxKind.NumericLiteral) {
    constant = Number(astText(table, argument));
  } else if (table.kinds[argument] === SyntaxKind.Identifier) {
    const argumentName = astText(table, argument);
    valueId = readIntern(argumentName, ctx);
    constant = argumentName === "Infinity" ? Infinity : argumentName === "NaN" ? NaN :
      readNumericConstant(valueId, ctx);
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
    const result = method === "isSafeInteger" ? Number.isSafeInteger(constant) :
      method === "isInteger" ? Number.isInteger(constant) : Number.isFinite(constant);
    movImm(dest, result ? 1 : 0, ctx);
    return true;
  }

  const storedString = valueId < 0 ? undefined : readU32(ctx.stringVals, valueId);
  if (valueId >= 0 && (ctx.booleanVars[valueId] || ctx.objectLayouts[valueId] !== undefined ||
      ctx.bufferSizes[valueId] !== undefined || ctx.runtimeStringVars[valueId] ||
      (storedString !== undefined && storedString !== 0))) return false;

  if (!isFloat) {
    if (method === "isInteger" || method === "isFinite") {
      movImm(dest, 1, ctx);
      return true;
    }
    const bound = valueRegister === 10 ? 11 : 10;
    movImm(dest, 1, ctx);
    movImm(bound, Number.MAX_SAFE_INTEGER, ctx);
    cmp({ reg: valueRegister }, { reg: bound }, ctx);
    const tooHigh = jccFalse(cmpJccFalse(CmpOp.Le), ctx);
    movImm(bound, -Number.MAX_SAFE_INTEGER, ctx);
    cmp({ reg: valueRegister }, { reg: bound }, ctx);
    const tooLow = jccFalse(cmpJccFalse(CmpOp.Ge), ctx);
    const done = jmp(ctx);
    const fail = ctx.instructs.length;
    patchJump(tooHigh, fail, ctx);
    patchJump(tooLow, fail, ctx);
    movImm(dest, 0, ctx);
    patchJump(done, ctx.instructs.length, ctx);
    return true;
  }

  if (isFloat && method === "isSafeInteger") return false;
  movQXmmFromReg(0, valueRegister, ctx);
  const integerRegister = valueRegister === 10 ? 11 : 10;
  if (method === "isFinite") {
    emitFloatExponent(valueRegister, ctx);
    movImm(dest, 1, ctx);
    cmp({ reg: valueRegister }, { imm: 0x7ff }, ctx);
    const notFinite = jccFalse(cmpJccFalse(CmpOp.Ne), ctx);
    const done = jmp(ctx);
    const fail = ctx.instructs.length;
    patchJump(notFinite, fail, ctx);
    movImm(dest, 0, ctx);
    patchJump(done, ctx.instructs.length, ctx);
    return true;
  }

  if (method === "isInteger") {
    movImm(dest, 0, ctx);
    emitFloatExponent(valueRegister, ctx);
    cmp({ reg: valueRegister }, { imm: 0x7ff }, ctx);
    const notFinite = jccFalse(cmpJccFalse(CmpOp.Ne), ctx);
    cmp({ reg: valueRegister }, { imm: 1075 }, ctx);
    const integralMagnitude = jccFalse(cmpJccFalse(CmpOp.Lt), ctx);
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
  const notFinite = jccFalse(cmpJccFalse(CmpOp.Ne), ctx);
  emitFloatToInteger(integerRegister, 0, ctx);
  cvtsi2sd(1, integerRegister, ctx);
  ucomisd(0, 1, ctx);
  const unordered = conditionalJump(0x8a, ctx);
  const fractional = conditionalJump(0x85, ctx);
  movImm(valueRegister, Number.MAX_SAFE_INTEGER, ctx);
  cmp({ reg: integerRegister }, { reg: valueRegister }, ctx);
  const tooHigh = jccFalse(cmpJccFalse(CmpOp.Le), ctx);
  movImm(valueRegister, -Number.MAX_SAFE_INTEGER, ctx);
  cmp({ reg: integerRegister }, { reg: valueRegister }, ctx);
  const tooLow = jccFalse(cmpJccFalse(CmpOp.Ge), ctx);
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

type TableExpressionEvaluator = (
  dest: number, table: AstTable, ctx: CompilerContext, index: number,
) => boolean;

function sourceMathMax(
  dest: number, table: AstTable, index: number, ctx: CompilerContext,
  evaluate: TableExpressionEvaluator,
): boolean {
  const callee = table.firstChildren[index];
  if (callee === -1 || table.kinds[callee] !== SyntaxKind.PropertyAccessExpression) return false;
  const receiver = table.firstChildren[callee];
  const property = receiver === -1 ? -1 : table.nextSiblings[receiver];
  if (receiver === -1 || property === -1 ||
      table.kinds[receiver] !== SyntaxKind.Identifier ||
      astText(table, receiver) !== "Math" || astText(table, property) !== "max") return false;
  const args: number[] = [];
  for (let arg = table.nextSiblings[callee]; arg !== -1; arg = table.nextSiblings[arg])
    args.push(arg);
  const result = maxTableExpressions(args, table, ctx, evaluate, isIntegerExpression);
  if (result === undefined) return false;
  if (result !== dest) movReg(dest, result, ctx);
  return true;
}

export function sourceCall(
  dest: number, table: AstTable, index: number, ctx: CompilerContext, statement = false,
  evaluate?: TableExpressionEvaluator,
): boolean {
  return (!!evaluate && sourceMathMax(dest, table, index, ctx, evaluate)) ||
    stringStartsWith(dest, table, index, ctx) ||
    numberPredicate(dest, table, index, ctx, evaluate) ||
    (!!evaluate && pluginCall(dest, table, table.firstChildren[index], ctx, statement, evaluate));
}

function resolveNamespaceFunction(table: AstTable, receiver: number, property: number, ctx: CompilerContext): number {
  const namespaceId = readIntern(astText(table, receiver), ctx);
  const memberId = readIntern(astText(table, property), ctx);
  return namespaceId === -1 || memberId === -1 ? -1 : namespaceFunction(namespaceId, memberId, ctx) ?? -1;
}

function unwrapExpression(table: AstTable, node: number): number {
  while (node !== -1 && (
    table.kinds[node] === SyntaxKind.ParenthesizedExpression ||
    table.kinds[node] === SyntaxKind.AsExpression ||
    table.kinds[node] === SyntaxKind.NonNullExpression ||
    table.kinds[node] === SyntaxKind.SatisfiesExpression
  )) node = table.firstChildren[node];
  return node;
}

function resolveUserFunction(table: AstTable, index: number, ctx: CompilerContext): number {
  const callee = unwrapExpression(table, table.firstChildren[index]);
  if (callee === -1) return -1;
  if (table.kinds[callee] === SyntaxKind.Identifier) return funcIndexById(readIntern(astText(table, callee), ctx), ctx);
  if (table.kinds[callee] !== SyntaxKind.PropertyAccessExpression) return -1;
  const receiverNode = table.firstChildren[callee];
  const property = receiverNode === -1 ? -1 : table.nextSiblings[receiverNode];
  const receiver = unwrapExpression(table, receiverNode);
  if (receiver === -1 || property === -1 || table.kinds[receiver] !== SyntaxKind.Identifier) return -1;
  return resolveNamespaceFunction(table, receiver, property, ctx);
}

// Lower calls to functions declared in the current source AST. Arguments are
// evaluated directly into the platform argument registers, then the shared
// rel32 call record is patched after function bodies are emitted.
function userCallArguments(
  table: AstTable,
  arg: number,
  ctx: CompilerContext,
  expr: (dest: number, table: AstTable, index: number) => boolean,
  argIndex: number,
): boolean {
  if (arg === -1) return true;
  if (argIndex >= ARG_REG_COUNT) return false;

  // Later arguments may contain calls. Preserve already evaluated ABI values
  // across those calls, which are free to reuse every argument register.
  for (let previous = 0; previous < argIndex; previous++) pushReg(argRegister(previous), ctx);
  const supported = expr(argRegister(argIndex), table, arg);
  for (let previous = argIndex - 1; previous >= 0; previous--) popReg(argRegister(previous), ctx);
  if (!supported) return false;

  return userCallArguments(table, table.nextSiblings[arg], ctx, expr, argIndex + 1);
}

export function sourceUserCall(
  dest: number,
  table: AstTable,
  index: number,
  ctx: CompilerContext,
  expr: (dest: number, table: AstTable, index: number) => boolean,
): boolean {
  const fi = resolveUserFunction(table, index, ctx);
  if (fi === -1) return false;
  const argumentCount = siblingCount(table, table.nextSiblings[table.firstChildren[index]]);
  if (argumentCount > ARG_REG_COUNT) {
    ctx.warnings.push(`source function call at byte ${table.starts[index]} has too many arguments`);
    return false;
  }
  const parameterCount = ctx.funcParamCounts[fi] ?? 0;
  if (argumentCount !== parameterCount) {
    ctx.warnings.push(
      `source function call at byte ${table.starts[index]} expects ${parameterCount} arguments but got ${argumentCount}`,
    );
    return false;
  }
  if (!userCallArguments(table, table.nextSiblings[table.firstChildren[index]], ctx, expr, 0)) {
    ctx.warnings.push(`source function argument at byte ${table.starts[index]} cannot be lowered`);
    return false;
  }
  recordCall(call(ctx), fi, ctx);
  if (dest !== CALL_CALL_R_RAX) movReg(dest, CALL_CALL_R_RAX, ctx);
  return true;
}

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
  if (type !== undefined) writeArg(list, index, ARG_STRING, writeIntern(type, ctx), ctx);
}

function writeExprArg(list: number, index: number, arg: any, ctx: CompilerContext, expr: Exprter): void {
  const kind = arg.kind;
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
  if (kind === SyntaxKind.TypeOfExpression) {
    writeCallTypeOfArg(list, index, arg, ctx);
    return;
  }
  warnUnsupported(arg, "call argument form is not supported", ctx);
}

// This compiler lowers a deliberately small, statically known subset. For
// `typeof`, classify the expression forms whose runtime category is known at
// compile time and intern the resulting JS typeof string as ordinary data.
export function typeofExpression(expr: ts.Expression, ctx: CompilerContext): string | undefined {
  const kind = expr.kind;
  if (kind === SyntaxKind.ParenthesizedExpression)
    return typeofExpression((expr).expression, ctx);
  if (kind === SyntaxKind.StringLiteral || kind === SyntaxKind.NoSubstitutionTemplateLiteral ||
      kind === SyntaxKind.TemplateExpression) return "string";
  if (kind === SyntaxKind.NumericLiteral) return "number";
  if (kind === SyntaxKind.BigIntLiteral) return "bigint";
  if (kind === SyntaxKind.RegularExpressionLiteral) return "object";
  if (kind === SyntaxKind.TrueKeyword || kind === SyntaxKind.FalseKeyword) return "boolean";
  if (kind === SyntaxKind.NullKeyword || kind === SyntaxKind.ArrayLiteralExpression ||
      kind === SyntaxKind.ObjectLiteralExpression) return "object";
  if (kind === SyntaxKind.FunctionExpression || kind === SyntaxKind.ArrowFunction) return "function";
  if (kind === SyntaxKind.TypeOfExpression) return "string";
  if (kind === SyntaxKind.VoidExpression) return "undefined";
  if (kind === SyntaxKind.DeleteExpression) return "boolean";
  if (kind === SyntaxKind.BinaryExpression) {
    const be = expr as ts.BinaryExpression;
    if (be.operatorToken.kind === SyntaxKind.EqualsEqualsToken || be.operatorToken.kind === SyntaxKind.EqualsEqualsEqualsToken ||
        be.operatorToken.kind === SyntaxKind.ExclamationEqualsToken || be.operatorToken.kind === SyntaxKind.ExclamationEqualsEqualsToken ||
        be.operatorToken.kind === SyntaxKind.LessThanToken || be.operatorToken.kind === SyntaxKind.LessThanEqualsToken ||
        be.operatorToken.kind === SyntaxKind.GreaterThanToken || be.operatorToken.kind === SyntaxKind.GreaterThanEqualsToken ||
        be.operatorToken.kind === SyntaxKind.AmpersandAmpersandToken || be.operatorToken.kind === SyntaxKind.BarBarToken)
      return "boolean";
    return evalString(expr, ctx) !== null || be.operatorToken.kind === SyntaxKind.PlusToken &&
      (typeofExpression(be.left, ctx) === "string" || typeofExpression(be.right, ctx) === "string")
      ? "string" : "number";
  }
  if (kind === SyntaxKind.PrefixUnaryExpression)
    return (expr as ts.PrefixUnaryExpression).operator === SyntaxKind.ExclamationToken ? "boolean" : "number";
  if (kind === SyntaxKind.Identifier) {
    const id = readIntern(identifierText(expr), ctx);
    if (identifierText(expr) === "undefined") return "undefined";
    if (identifierText(expr) === "NaN" || identifierText(expr) === "Infinity") return "number";
    if (identifierText(expr) === "console" || identifierText(expr) === "process" || identifierText(expr) === "Bun") return "object";
    if (id !== -1 && readU32(ctx.stringVals, id) !== undefined && readU32(ctx.stringVals, id) !== 0)
      return "string";
    if (funcIndex(identifierText(expr), ctx) !== -1) return "function";
    if (id !== -1 && (ctx.objectLayouts[id] !== undefined || ctx.bufferSizes[id] !== undefined))
      return "object";
    if (readNameLocation(id, ctx) !== undefined) return "number";
    return "undefined";
  }
  if (kind === SyntaxKind.CallExpression) return "number";
  return undefined;
}

// Bun.argv includes the Bun executable and script path before user arguments.
// A source onde process has only its own executable at argv[0], so Bun.argv[n]
// for n >= 2 maps to the source process stack's argv[n - 1].
export function bunArgIndex(expr: ts.Expression): number | undefined {
  if (expr.kind !== SyntaxKind.ElementAccessExpression) return undefined;
  const access = expr;
  const base = access.expression;
  const index = access.argumentExpression;
  if (base.kind !== SyntaxKind.PropertyAccessExpression || !index || index.kind !== SyntaxKind.NumericLiteral)
    return undefined;
  const property = base;
  if (property.expression.kind !== SyntaxKind.Identifier ||
      identifierText(property.expression) !== "Bun" || property.name.kind !== SyntaxKind.Identifier ||
      identifierText(property.name) !== "argv")
    return undefined;
  const n = Number((index).text);
  return Number.isSafeInteger(n) && n >= 2 ? n : undefined;
}

export function bunArg(dest: number, index: number, ctx: CompilerContext): void {
  // At process entry rsp points to argc, followed by argv[0]. In a function,
  // include both the call return address and the six saved variable registers.
  load(dest === CALL_R_R11 ? CALL_R_R10 : CALL_R_R11, 4, ctx.localNames ? 56 : 0, ctx);
  cmp({ reg: dest === CALL_R_R11 ? CALL_R_R10 : CALL_R_R11 }, { imm: index }, ctx);
  const missing = jccFalse(cmpJccFalse(CmpOp.Ge), ctx);
  load(dest, 4, (ctx.localNames ? 56 : 0) + index * 8, ctx);
  const done = jmp(ctx);
  patchJump(missing, ctx.instructs.length, ctx);
  movImm(dest, 0, ctx);
  patchJump(done, ctx.instructs.length, ctx);
}

function isBunSpawnCall(callee: any): boolean {
  return callee.kind === SyntaxKind.PropertyAccessExpression &&
    (callee).name.kind === SyntaxKind.Identifier &&
    identifierText((callee).name) === "spawn" &&
    (callee).expression.kind === SyntaxKind.Identifier &&
    identifierText((callee).expression) === "Bun";
}

function resolveArgList(callExpr: ts.CallExpression, ctx: CompilerContext, expr: Exprter): number {
  const list = writeArgList(callExpr.arguments.length, ctx);
  const spawn = isBunSpawnCall(callExpr.expression);
  for (let i = 0; i < callExpr.arguments.length; i++) {
    if (spawn && i === 1 && callExpr.arguments[i].kind === SyntaxKind.ObjectLiteralExpression) {
      writeArg(list, i, ARG_LIST, writeArgList(0, ctx), ctx);
      continue;
    }
    writeExprArg(list, i, callExpr.arguments[i], ctx, expr);
  }
  return list;
}

// TypeScript AST nodes can be plain structural objects in the bootstrap
// frontend; getChildren() is not guaranteed to exist. Shared traversal supports
// both nested-call checks and division/modulo checks.
function visitNodeValue(value: unknown, visit: (child: ts.Node) => boolean): boolean {
  if (value === null || typeof value !== "object") return false;
  const child = value as { [key: string]: unknown; kind?: unknown; length?: unknown };
  if (typeof child.kind === "number") return visit(value as ts.Node);
  if (typeof child.length !== "number") return false;
  for (let i = 0; i < (child.length as number); i++) {
    const item = child[String(i)];
    if (item !== null && typeof item === "object" &&
        typeof (item as { kind?: unknown }).kind === "number" &&
        visit(item as ts.Node)) return true;
  }
  return false;
}

function visitNodeChildren(node: ts.Node, visit: (child: ts.Node) => boolean): boolean {
  const record = node as unknown as { [key: string]: unknown };
  for (const key in record) {
    if (key === "parent" || key === "symbol" || key === "locals" ||
        key === "flowNode" || key === "emitNode" || key === "original" ||
        key === "jsDocCache") continue;
    if (visitNodeValue(record[key], visit)) return true;
  }
  return false;
}

export function containsCall(node: ts.Node): boolean {
  if (node.kind === SyntaxKind.CallExpression) return true;
  return visitNodeChildren(node, containsCall);
}

export function containsDivMod(node: ts.Node): boolean {
  if (node.kind === SyntaxKind.BinaryExpression) {
    const op = binOpOf((node as ts.BinaryExpression).operatorToken.kind);
    if (op === BinOp.Div || op === BinOp.Mod) return true;
  }
  return visitNodeChildren(node, containsDivMod);
}

// Marshal one call argument into `reg`. Returns false (ting nothing) for
// anything we cannot materialise into a single register.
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
  const args = callExpr.arguments;
  if (args.length > ARG_REG_COUNT) {
    warnUnsupported(callExpr, `functions support at most ${ARG_REG_COUNT} arguments`, ctx);
    return undefined;
  }
  const parameterCount = ctx.funcParamCounts[fi] ?? 0;
  if (args.length !== parameterCount) {
    warnUnsupported(callExpr, `function expects ${parameterCount} arguments but got ${args.length}`, ctx);
    return undefined;
  }

  for (let i = 0; i < args.length; i++) {
    // A nested call in a later argument may reuse every ABI argument register.
    // Keep earlier, already-evaluated arguments live across that evaluation.
    for (let previous = 0; previous < i; previous++)
      pushReg(argRegister(previous), ctx);
    const supported = callArgument(argRegister(i), args[i], ctx, expr);
    for (let previous = i - 1; previous >= 0; previous--)
      popReg(argRegister(previous), ctx);
    if (!supported) {
      warnUnsupported(args[i], "function argument cannot be lowered", ctx);
      return undefined;
    }
  }

  recordCall(call(ctx), fi, ctx);
  return CALL_CALL_R_RAX;
}

// Lower the self-host CLI's small `['build', 'compile'].includes(Bun.argv[n])`
// check without allocating an array object. This intentionally accepts only
// literal strings and one argv operand so all bytes and branches are known.
function isSupportedArgvStringValues(values: any[]): boolean {
  for (const value of values) {
    if (value.kind !== SyntaxKind.StringLiteral && value.kind !== SyntaxKind.NoSubstitutionTemplateLiteral)
      return false;
    if (value.text.includes("\0")) return false;
  }
  return true;
}

function emitArgvStringComparison(value: any, ctx: CompilerContext): number[] {
  const id = writeIntern(value.text, ctx);
  const missJumps: number[] = [];
  for (let i = 0; i <= ctx.internLengths[id]; i++) {
    loadByte(CALL_R_R11, CALL_R_R10, i, ctx);
    cmp({ reg: CALL_R_R11 }, {
      imm: i === ctx.internLengths[id] ? 0 : ctx.internPool.getUint8(ctx.internStarts[id] + i),
    }, ctx);
    missJumps.push(jccFalse(cmpJccFalse(CmpOp.Eq), ctx));
  }
  return missJumps;
}

function patchArgvStringMisses(missJumps: number[], ctx: CompilerContext): void {
  const nextValue = ctx.instructs.length;
  for (const jump of missJumps) patchJump(jump, nextValue, ctx);
}

function emitArgvStringIncludesFallback(foundJumps: number[], ctx: CompilerContext): void {
  movImm(CALL_CALL_R_RAX, 0, ctx);
  const done = ctx.instructs.length;
  for (const jump of foundJumps) patchJump(jump, done, ctx);
}

function emitArgvStringIncludesValues(values: any[], ctx: CompilerContext): void {
  const foundJumps: number[] = [];
  for (const value of values) {
    patchArgvStringMisses(emitArgvStringComparison(value, ctx), ctx);
    movImm(CALL_CALL_R_RAX, 1, ctx);
    foundJumps.push(jmp(ctx));
  }
  emitArgvStringIncludesFallback(foundJumps, ctx);
}

function argvStringIncludes(callExpr: ts.CallExpression, ctx: CompilerContext): number | undefined {
  if (callExpr.arguments.length !== 1) return undefined;
  const values = ((callExpr.expression as ts.PropertyAccessExpression).expression as ts.ArrayLiteralExpression).elements;
  const argIndex = bunArgIndex(callExpr.arguments[0]);
  if (argIndex === undefined || !isSupportedArgvStringValues(values)) return undefined;
  bunArg(CALL_R_R10, argIndex, ctx);
  emitArgvStringIncludesValues(values, ctx);
  return CALL_CALL_R_RAX;
}

function runtimeStringRegister(expr: ts.Expression, ctx: CompilerContext): number | undefined {
  const argvIndex = bunArgIndex(expr);
  if (argvIndex !== undefined) {
    bunArg(CALL_CALL_R_RAX, argvIndex, ctx);
    return CALL_CALL_R_RAX;
  }
  if (expr.kind === SyntaxKind.Identifier) {
    const name = identifierText(expr);
    const id = readIntern(name, ctx);
    if (id !== -1 && ctx.runtimeStringVars[id]) return readNameArg(name, ctx);
  }
  return undefined;
}

export function callExpression(callExpr: ts.CallExpression, ctx: CompilerContext, expr: Exprter): number | undefined {
  const callee = callExpr.expression;

  if (callee.kind === SyntaxKind.PropertyAccessExpression) {
    const access = callee;
    if (access.expression.kind === SyntaxKind.Identifier &&
        identifierText(access.expression) === "Math" &&
        access.name.kind === SyntaxKind.Identifier && identifierText(access.name) === "max") {
      if (!resolveMember("Math", "max", ctx)) {
        warnUnsupported(callee, "API Math.max() is not implemented or its plugin is disabled", ctx);
        return undefined;
      }
      for (const arg of callExpr.arguments) {
        if (typeofExpression(arg, ctx) !== "number")
          throw new TypeError("Math.max arguments must be numeric expressions");
      }
      return maxExpressions(callExpr.arguments, ctx, expr, callExpression);
    }

  }

  // fn(...) where fn is declared in this file
  if (callee.kind === SyntaxKind.Identifier) {
    const fi = funcIndex(identifierText(callee), ctx);
    if (fi !== -1) return evalUserCall(callExpr, fi, ctx, expr);
  }

  if (callee.kind === SyntaxKind.PropertyAccessExpression) {
    const property = callee;
    if (property.name.kind === SyntaxKind.Identifier && identifierText(property.name) === "includes" &&
        property.expression.kind === SyntaxKind.ArrayLiteralExpression) {
      const result = argvStringIncludes(callExpr, ctx);
      if (result !== undefined) return result;
      warnUnsupported(callee, "Array.includes() requires a literal string array and Bun.argv[n]", ctx);
      return undefined;
    }
  }

  if (callee.kind === SyntaxKind.PropertyAccessExpression) {
    const property = callee;
    if (property.name.kind === SyntaxKind.Identifier &&
        (identifierText(property.name) === "endsWith" || identifierText(property.name) === "includes")) {
      const method = identifierText(property.name);
      if (callExpr.arguments.length !== 1) {
        warnUnsupported(callee, `String.${method}() currently requires exactly one argument`, ctx);
        return undefined;
      }
      const needle = evalString(callExpr.arguments[0], ctx);
      if (needle === null) {
        warnUnsupported(callee, `String.${method}() requires a compile-time string search value`, ctx);
        return undefined;
      }

      const folded = method === "endsWith"
        ? stringEndsWith(CALL_CALL_R_RAX, property.expression, callExpr.arguments[0], ctx)
        : stringIncludes(CALL_CALL_R_RAX, property.expression, callExpr.arguments[0], ctx);
      if (folded) return CALL_CALL_R_RAX;

      const receiver = runtimeStringRegister(property.expression, ctx);
      const lowered = receiver === undefined ? false : method === "endsWith"
        ? cStringEndsWith(CALL_CALL_R_RAX, receiver, needle, ctx)
        : cStringIncludes(CALL_CALL_R_RAX, receiver, needle, ctx);
      if (lowered) return CALL_CALL_R_RAX;
      warnUnsupported(callee, `String.${method}() receiver must be compile-time or runtime C string`, ctx);
      return undefined;
    }
  }

  const args = resolveArgList(callExpr, ctx, expr);
  if (callee.kind === SyntaxKind.PropertyAccessExpression) {
    const pa = callee;
    if (pa.expression.kind === SyntaxKind.Identifier) {
      const receiver = identifierText(pa.expression);
      const method = identifierText(pa.name);
      const blob = getBlob(receiver, ctx);
      if (blob !== -1) {
        const result = blobCall(receiver, method, ctx);
        if (result === undefined) warnUnsupported(callee, `Blob.${method}() is not implemented`, ctx);
        return result;
      }
    }
    if (pa.expression.kind !== SyntaxKind.Identifier) {
      warnUnsupported(callee, "method calls on computed expressions are not supported", ctx);
      return undefined;
    }
    const mod = identifierText(pa.expression);
    const method = identifierText(pa.name);
    const namespaceId = readIntern(mod, ctx);
    const memberId = readIntern(method, ctx);
    const linkedFunction = namespaceId === -1 || memberId === -1
      ? undefined
      : namespaceFunction(namespaceId, memberId, ctx);
    if (linkedFunction !== undefined) return evalUserCall(callExpr, linkedFunction, ctx, expr);
    const member = resolveMember(mod, method, ctx);
    if (!member) {
      warnUnsupported(callee, `API ${mod}.${method}() is not implemented or its plugin is disabled`, ctx);
      return undefined;
    }
    try {
      return member(args, ctx);
    } catch (error) {
      const reason = error instanceof Error ? error.message : String(error);
      warnUnsupported(callee, `API ${mod}.${method}() could not be lowered: ${reason}`, ctx);
      if (ctx.deferPluginErrors) {
        ctx.pluginErrors.push(`${mod}.${method}: ${reason}`);
        return undefined;
      }
      throw error;
    }
  }
  if (callee.kind === SyntaxKind.Identifier) {
    const name = identifierText(callee);
    const id = readIntern(name, ctx);
    if (id !== -1 && ctx.imports.includes(id)) {
      const builtin = ctx.builtins[id];
      if (builtin) {
        try {
          return builtin(args, ctx);
        } catch (error) {
          const reason = error instanceof Error ? error.message : String(error);
          warnUnsupported(callee, `API ${name}() could not be lowered: ${reason}`, ctx);
          if (ctx.deferPluginErrors) {
            ctx.pluginErrors.push(`${name}: ${reason}`);
            return undefined;
          }
          throw error;
        }
      }
    }
    warnUnsupported(callee, `function API ${name}() is not implemented or not imported`, ctx);
    return undefined;
  }
  warnUnsupported(callee, "this call target is not supported", ctx);
  return undefined;
}
