import type * as ts from "typescript";
import { SyntaxKind } from "../parser/syntax";
import { identifierText } from "../parser/typescript";
import { CompilerContext, namespaceFunction } from "./context";
import { readIntern, writeIntern } from "../name";
import {
  ARG_ARGV_INDEX, ARG_BYTE_BUFFER, ARG_CSTRING_REGISTER, ARG_FLOAT_REGISTER, ARG_LIST, ARG_NUMBER, ARG_REGISTER, ARG_STRING, readU32, writeU32, writeArg, writeArgList,
} from "./args";
import { resolveMember } from "../plugin";
import {
  Operand, cmpJccFalse, addImm, addReg, call, cmp, divMod, imulImm,
  imulReg, jccFalse, jmp, load, loadByte, loadByteIndexed, loadElem,
  loadElemIndexed, movImm, movReg, neg, popReg, pushReg,
  storeElem, storeElemImm, storeElemIndexed, subImm, subReg, patchJump,
} from "./control-flow";
import { BinOp, CmpOp, binOpOf, cmpOpOf, compoundOpOf, swapCmp } from "./ops";
import {
  allocArray, allocBlob, allocObject, allocTypedArray, blobCall, dataAddr, stringAddr,
  evalString, getBlob, getBuffer, blobLength, blobType, bufferLength, bufferSigned,
  bufferSize, numericLiteral, objectPropertyOffset,
} from "./tables";
import { ARG_REGS, funcIndex, readNameArg, recordCall } from "./functions";
import { readNameId, writeNameId } from "../name";
import { warnUnsupported } from "../diagnostic";
import { maxExpressions } from "../plugins/math";
import { cStringEndsWith, cStringIncludes, stringEndsWith, stringIncludes } from "./string";
import { AstTable, nodeLength, operatorText } from "../parser/ast";
import { readUtf8 } from "../name";

type Exprter = (dest: number, expr: ts.Expression, ctx: CompilerContext) => boolean;

const R_RAX = 0;
const R_R10 = 10;
const R_R11 = 11;

function astText(table: AstTable, index: number): string {
  return readUtf8(table.source, table.starts[index], nodeLength(table, index));
}

function nativeFunctionExists(table: AstTable, name: string): boolean {
  for (let statement = table.firstChildren[0]; statement !== -1; statement = table.nextSiblings[statement]) {
    if (table.kinds[statement] !== SyntaxKind.FunctionDeclaration) continue;
    const nameNode = table.firstChildren[statement];
    if (nameNode !== -1 && astText(table, nameNode) === name) return true;
  }
  return false;
}

export function nativeTypeof(table: AstTable, index: number, ctx: CompilerContext): string | undefined {
  switch (table.kinds[index]) {
    case SyntaxKind.ParenthesizedExpression:
      return nativeTypeof(table, table.firstChildren[index], ctx);
    case SyntaxKind.StringLiteral:
    case SyntaxKind.NoSubstitutionTemplateLiteral:
    case SyntaxKind.TemplateExpression:
      return "string";
    case SyntaxKind.NumericLiteral:
      return "number";
    case SyntaxKind.TrueKeyword:
    case SyntaxKind.FalseKeyword:
      return "boolean";
    case SyntaxKind.NullKeyword:
    case SyntaxKind.ArrayLiteralExpression:
    case SyntaxKind.ObjectLiteralExpression:
      return "object";
    case SyntaxKind.CallExpression:
      return "number";
    case SyntaxKind.PrefixUnaryExpression:
      return operatorText(table, index) === "!"
        ? "boolean" : "number";
    case SyntaxKind.Identifier: {
      const name = astText(table, index);
      if (name === "undefined") return "undefined";
      if (name === "NaN" || name === "Infinity") return "number";
      if (name === "console" || name === "process" || name === "Bun") return "object";
      if (nativeFunctionExists(table, name) || funcIndex(name, ctx) !== -1) return "function";
      const id = readIntern(name, ctx);
      if (id !== -1 && readU32(ctx.stringVals, id) !== undefined && readU32(ctx.stringVals, id) !== 0)
        return "string";
      if (id !== -1 && (ctx.objectLayouts[id] !== undefined || ctx.bufferSizes[id] !== undefined))
        return "object";
      if (readNameId(id, ctx) !== undefined) return "number";
      return undefined;
    }
    default:
      return undefined;
  }
}

function writeNativeArg(list: number, argIndex: number, table: AstTable, index: number, ctx: CompilerContext): boolean {
  const kind = table.kinds[index];
  const text = astText(table, index);
  if (kind === SyntaxKind.TypeOfExpression) {
    const type = nativeTypeof(table, table.firstChildren[index], ctx);
    if (type === undefined) return false;
    writeArg(list, argIndex, ARG_STRING, writeIntern(type, ctx), ctx);
    return true;
  }
  if (kind === SyntaxKind.StringLiteral) {
    writeArg(list, argIndex, ARG_STRING, writeIntern(text.slice(1, -1), ctx), ctx);
    return true;
  }
  if (kind === SyntaxKind.NumericLiteral) {
    const value = Number(text);
    if (!Number.isFinite(value)) return false;
    writeArg(list, argIndex, ARG_NUMBER, value, ctx);
    return true;
  }
  if (kind === SyntaxKind.Identifier) {
    if (text === "NaN" || text === "Infinity") {
      writeArg(list, argIndex, ARG_NUMBER, text === "NaN" ? Number.NaN : Number.POSITIVE_INFINITY, ctx);
      return true;
    }
    const id = readIntern(text, ctx);
    const byteBuffer = getBuffer(text, ctx);
    if (byteBuffer !== -1 && bufferSize(byteBuffer, ctx) === 1) {
      writeArg(list, argIndex, ARG_BYTE_BUFFER, byteBuffer, ctx);
      return true;
    }
    if (id !== -1 && ctx.runtimeStringVars[id]) {
      const reg = readNameArg(text, ctx);
      if (reg === undefined) return false;
      writeArg(list, argIndex, ARG_CSTRING_REGISTER, reg, ctx);
      return true;
    }
    const stored = id === -1 ? undefined : readU32(ctx.stringVals, id);
    if (stored !== undefined && stored !== 0) {
      writeArg(list, argIndex, ARG_STRING, stored - 1, ctx);
      return true;
    }
    const reg = readNameArg(text, ctx);
    if (reg === undefined) return false;
    writeArg(list, argIndex, ctx.floatVars[id] ? ARG_FLOAT_REGISTER : ARG_REGISTER, reg, ctx);
    return true;
  }
  if (kind === SyntaxKind.ElementAccessExpression) {
    const base = table.firstChildren[index];
    const arg = table.nextSiblings[base];
    const object = table.firstChildren[base];
    const property = table.nextSiblings[object];
    if (table.kinds[base] !== SyntaxKind.PropertyAccessExpression ||
        astText(table, object) !== "Bun" || astText(table, property) !== "argv" ||
        table.kinds[arg] !== SyntaxKind.NumericLiteral) return false;
    const argvIndex = Number(astText(table, arg));
    if (!Number.isSafeInteger(argvIndex) || argvIndex < 2) return false;
    writeArg(list, argIndex, ARG_ARGV_INDEX, argvIndex, ctx);
    return true;
  }
  if (kind === SyntaxKind.ArrayLiteralExpression) {
    let count = 0;
    for (let el = table.firstChildren[index]; el !== -1; el = table.nextSiblings[el]) count++;
    const childList = writeArgList(count, ctx);
    let i = 0;
    for (let el = table.firstChildren[index]; el !== -1; el = table.nextSiblings[el], i++) {
      if (!writeNativeArg(childList, i, table, el, ctx)) return false;
    }
    writeArg(list, argIndex, ARG_LIST, childList, ctx);
    return true;
  }
  return false;
}

// Lower a native AST call through the same registered plugin emitters as the
// TypeScript frontend. The call's callee and arguments stay as row indexes.
export function nativeCall(dest: number, table: AstTable, index: number, ctx: CompilerContext, statement = false): boolean {
  const callee = table.firstChildren[index];
  let member: ((args: number, ctx: CompilerContext) => any) | undefined;
  let name: string;
  if (table.kinds[callee] === SyntaxKind.PropertyAccessExpression) {
    const receiver = table.firstChildren[callee];
    const property = table.nextSiblings[receiver];
    if (table.kinds[receiver] !== SyntaxKind.Identifier) return false;
    name = `${astText(table, receiver)}.${astText(table, property)}`;
    const namespaceId = readIntern(name, ctx);
    member = namespaceId !== -1 && ctx.imports.includes(namespaceId)
      ? ctx.builtins[namespaceId] as ((args: number, ctx: CompilerContext) => any) | undefined
      : resolveMember(astText(table, receiver), astText(table, property), ctx);
  } else if (table.kinds[callee] === SyntaxKind.Identifier) {
    name = astText(table, callee);
    const id = readIntern(name, ctx);
    if (id === -1 || !ctx.imports.includes(id)) return false;
    member = ctx.builtins[id] as ((args: number, ctx: CompilerContext) => any) | undefined;
  } else return false;
  if (!member) return false;

  let count = 0;
  for (let arg = table.nextSiblings[callee]; arg !== -1; arg = table.nextSiblings[arg]) count++;
  const args = writeArgList(count, ctx);
  let argIndex = 0;
  for (let arg = table.nextSiblings[callee]; arg !== -1; arg = table.nextSiblings[arg], argIndex++)
    if (!writeNativeArg(args, argIndex, table, arg, ctx)) return false;

  try {
    const result = member(args, ctx);
    if (typeof result === "number" && result !== dest) movReg(dest, result, ctx);
    return typeof result === "number" || statement;
  } catch (error) {
    const reason = error instanceof Error ? error.message : String(error);
    ctx.warnings.push(`native API ${name}() could not be lowered: ${reason}`);
    if (ctx.deferPluginErrors) {
      ctx.pluginErrors.push(`${name}: ${reason}`);
      return false;
    }
    throw error;
  }
}

// Lower calls to functions declared in the current native AST. Arguments are
// evaluated directly into the platform argument registers, then the shared
// rel32 call record is patched after function bodies are emitted.
export function nativeUserCall(
  dest: number,
  table: AstTable,
  index: number,
  ctx: CompilerContext,
  expr: (dest: number, table: AstTable, index: number) => boolean,
): boolean {
  const callee = table.firstChildren[index];
  if (callee === -1) return false;
  let fi = -1;
  if (table.kinds[callee] === SyntaxKind.Identifier) {
    fi = funcIndex(astText(table, callee), ctx);
  } else if (table.kinds[callee] === SyntaxKind.PropertyAccessExpression) {
    const receiver = table.firstChildren[callee];
    const property = receiver === -1 ? -1 : table.nextSiblings[receiver];
    if (receiver === -1 || property === -1 || table.kinds[receiver] !== SyntaxKind.Identifier) return false;
    const namespaceId = readIntern(astText(table, receiver), ctx);
    const memberId = readIntern(astText(table, property), ctx);
    fi = namespaceId === -1 || memberId === -1 ? -1 : namespaceFunction(namespaceId, memberId, ctx) ?? -1;
  } else return false;
  if (fi === -1) return false;

  let count = 0;
  for (let arg = table.nextSiblings[callee]; arg !== -1; arg = table.nextSiblings[arg]) count++;
  if (count > ARG_REGS.length) {
    ctx.warnings.push(`native function call at byte ${table.starts[index]} has too many arguments`);
    return false;
  }
  let argIndex = 0;
  for (let arg = table.nextSiblings[callee]; arg !== -1; arg = table.nextSiblings[arg], argIndex++) {
    if (!expr(ARG_REGS[argIndex], table, arg)) {
      ctx.warnings.push(`native function argument at byte ${table.starts[arg]} cannot be lowered`);
      return false;
    }
  }
  recordCall(call(ctx), fi, ctx);
  if (dest !== R_RAX) movReg(dest, R_RAX, ctx);
  return true;
}

function writeExprArg(list: number, index: number, arg: ts.Expression, ctx: CompilerContext, expr: Exprter): void {
  switch (arg.kind) {
    case SyntaxKind.StringLiteral:
      writeArg(list, index, ARG_STRING, writeIntern((arg as ts.StringLiteral).text, ctx), ctx);
      return;
    case SyntaxKind.NumericLiteral:
      writeArg(list, index, ARG_NUMBER, Number((arg as ts.NumericLiteral).text), ctx);
      return;

    case SyntaxKind.NoSubstitutionTemplateLiteral:
      writeArg(list, index, ARG_STRING, writeIntern((arg as ts.NoSubstitutionTemplateLiteral).text, ctx), ctx);
      return;

    case SyntaxKind.ElementAccessExpression: {
      const argvIndex = bunArgIndex(arg);
      if (argvIndex !== undefined) writeArg(list, index, ARG_ARGV_INDEX, argvIndex, ctx);
      else warnUnsupported(arg, "call argument must use a literal Bun.argv index", ctx);
      return;
    }

    case SyntaxKind.ArrayLiteralExpression: {
      const elements = (arg as ts.ArrayLiteralExpression).elements;
      const childList = writeArgList(elements.length, ctx);
      for (let i = 0; i < elements.length; i++) writeExprArg(childList, i, elements[i], ctx, expr);
      writeArg(list, index, ARG_LIST, childList, ctx);
      return;
    }

    case SyntaxKind.AwaitExpression: {
      const awaited = (arg as ts.AwaitExpression).expression;
      if (awaited.kind === SyntaxKind.PropertyAccessExpression) {
        const access = awaited as ts.PropertyAccessExpression;
        if (access.name.kind === SyntaxKind.Identifier && identifierText(access.name) === "exited" && access.expression.kind === SyntaxKind.Identifier) {
          const reg = readNameArg(identifierText(access.expression as ts.Identifier), ctx);
          if (reg !== undefined) {
            writeArg(list, index, ARG_REGISTER, reg, ctx);
            return;
          }
        }
      }
      warnUnsupported(arg, "awaited process exit must refer to a spawned process", ctx);
      return;
    }

    case SyntaxKind.BinaryExpression:
    case SyntaxKind.TemplateExpression: {
      const str = evalString(arg, ctx);
      if (str !== null) {
        writeArg(list, index, ARG_STRING, writeIntern(str, ctx), ctx);
      }
      return;
    }

    case SyntaxKind.Identifier: {
      const name = identifierText(arg as ts.Identifier);
      if (name === "NaN" || name === "Infinity") {
        writeArg(list, index, ARG_NUMBER, name === "NaN" ? Number.NaN : Number.POSITIVE_INFINITY, ctx);
        return;
      }
      const nameId = readIntern(name, ctx);
      const byteBuffer = getBuffer(name, ctx);
      if (byteBuffer !== -1 && bufferSize(byteBuffer, ctx) === 1) {
        writeArg(list, index, ARG_BYTE_BUFFER, byteBuffer, ctx);
        return;
      }
      if (nameId !== -1 && ctx.runtimeStringVars[nameId]) {
        const reg = readNameArg(name, ctx);
        if (reg !== undefined) writeArg(list, index, ARG_CSTRING_REGISTER, reg, ctx);
        return;
      }
      const storedId = nameId === -1 ? undefined : readU32(ctx.stringVals, nameId);
      if (storedId !== undefined && storedId !== 0) {
        writeArg(list, index, ARG_STRING, storedId - 1, ctx);
        return;
      }
      const reg = readNameArg(name, ctx);
      if (reg !== undefined) writeArg(list, index, ctx.floatVars[nameId] ? ARG_FLOAT_REGISTER : ARG_REGISTER, reg, ctx);
      return;
    }

    case SyntaxKind.PrefixUnaryExpression: {
      const unary = arg as ts.PrefixUnaryExpression;
      if (unary.operator === SyntaxKind.MinusToken && unary.operand.kind === SyntaxKind.NumericLiteral)
        writeArg(list, index, ARG_NUMBER, -Number((unary.operand as ts.NumericLiteral).text), ctx);
      return;
    }

    case SyntaxKind.TypeOfExpression: {
      const type = typeofExpression((arg as ts.TypeOfExpression).expression, ctx);
      if (type !== undefined) writeArg(list, index, ARG_STRING, writeIntern(type, ctx), ctx);
      return;
    }
    default:
      warnUnsupported(arg, "call argument form is not supported", ctx);
      return;
  }
}

// This compiler lowers a deliberately small, statically known subset. For
// `typeof`, classify the expression forms whose runtime category is known at
// compile time and intern the resulting JS typeof string as ordinary data.
export function typeofExpression(expr: ts.Expression, ctx: CompilerContext): string | undefined {
  if (expr.kind === SyntaxKind.ParenthesizedExpression)
    return typeofExpression((expr as ts.ParenthesizedExpression).expression, ctx);

  switch (expr.kind) {
    case SyntaxKind.StringLiteral:
    case SyntaxKind.NoSubstitutionTemplateLiteral:
    case SyntaxKind.TemplateExpression:
      return "string";
    case SyntaxKind.NumericLiteral:
      return "number";
    case SyntaxKind.TrueKeyword:
    case SyntaxKind.FalseKeyword:
      return "boolean";
    case SyntaxKind.NullKeyword:
    case SyntaxKind.ArrayLiteralExpression:
    case SyntaxKind.ObjectLiteralExpression:
      return "object";
    case SyntaxKind.FunctionExpression:
    case SyntaxKind.ArrowFunction:
      return "function";
    case SyntaxKind.VoidExpression:
      return "undefined";
    case SyntaxKind.DeleteExpression:
      return "boolean";
    case SyntaxKind.BinaryExpression: {
      const be = expr as ts.BinaryExpression;
      const operator = be.operatorToken.kind;
      if ([
        SyntaxKind.EqualsEqualsToken, SyntaxKind.EqualsEqualsEqualsToken,
        SyntaxKind.ExclamationEqualsToken, SyntaxKind.ExclamationEqualsEqualsToken,
        SyntaxKind.LessThanToken, SyntaxKind.LessThanEqualsToken,
        SyntaxKind.GreaterThanToken, SyntaxKind.GreaterThanEqualsToken,
        SyntaxKind.AmpersandAmpersandToken, SyntaxKind.BarBarToken,
      ].includes(operator)) return "boolean";
      return evalString(expr, ctx) !== null || be.operatorToken.kind === SyntaxKind.PlusToken &&
        (typeofExpression(be.left, ctx) === "string" || typeofExpression(be.right, ctx) === "string")
        ? "string" : "number";
    }
    case SyntaxKind.PrefixUnaryExpression: {
      const ue = expr as ts.PrefixUnaryExpression;
      return ue.operator === SyntaxKind.ExclamationToken ? "boolean" : "number";
    }
    case SyntaxKind.Identifier: {
      const name = identifierText(expr as ts.Identifier);
      if (name === "undefined") return "undefined";
      if (name === "NaN" || name === "Infinity") return "number";
      if (name === "console" || name === "process" || name === "Bun") return "object";
      const id = readIntern(name, ctx);
      if (id !== -1 && readU32(ctx.stringVals, id) !== undefined && readU32(ctx.stringVals, id) !== 0)
        return "string";
      if (funcIndex(name, ctx) !== -1) return "function";
      if (id !== -1 && (ctx.objectLayouts[id] !== undefined || ctx.bufferSizes[id] !== undefined))
        return "object";
      if (readNameId(id, ctx) !== undefined) return "number";
      return "undefined";
    }
    case SyntaxKind.CallExpression:
      return "number";
    default:
      return undefined;
  }
}

// Bun.argv includes the Bun executable and script path before user arguments.
// A native onde process has only its own executable at argv[0], so Bun.argv[n]
// for n >= 2 maps to the native process stack's argv[n - 1].
export function bunArgIndex(expr: ts.Expression): number | undefined {
  if (expr.kind !== SyntaxKind.ElementAccessExpression) return undefined;
  const access = expr as ts.ElementAccessExpression;
  const base = access.expression;
  const index = access.argumentExpression;
  if (base.kind !== SyntaxKind.PropertyAccessExpression || !index || index.kind !== SyntaxKind.NumericLiteral)
    return undefined;
  const property = base as ts.PropertyAccessExpression;
  if (property.expression.kind !== SyntaxKind.Identifier ||
      identifierText(property.expression as ts.Identifier) !== "Bun" || property.name.kind !== SyntaxKind.Identifier ||
      identifierText(property.name) !== "argv")
    return undefined;
  const n = Number((index as ts.NumericLiteral).text);
  return Number.isSafeInteger(n) && n >= 2 ? n : undefined;
}

export function bunArg(dest: number, index: number, ctx: CompilerContext): void {
  // At process entry rsp points to argc, followed by argv[0]. In a function,
  // include both the call return address and the four saved variable registers.
  const frameSize = ctx.localNames ? 40 : 0;
  const argc = dest === R_R11 ? R_R10 : R_R11;
  load(argc, 4, frameSize, ctx);
  cmp({ reg: argc }, { imm: index }, ctx);
  const missing = jccFalse(cmpJccFalse(CmpOp.Ge), ctx);
  load(dest, 4, frameSize + index * 8, ctx);
  const done = jmp(ctx);
  patchJump(missing, ctx.instructs.length, ctx);
  movImm(dest, 0, ctx);
  patchJump(done, ctx.instructs.length, ctx);
}

function resolveArgList(callExpr: ts.CallExpression, ctx: CompilerContext, expr: Exprter): number {
  const args = callExpr.arguments;
  const list = writeArgList(args.length, ctx);
  const callee = callExpr.expression;
  const spawn = callee.kind === SyntaxKind.PropertyAccessExpression &&
    (callee as ts.PropertyAccessExpression).name.kind === SyntaxKind.Identifier &&
    identifierText((callee as ts.PropertyAccessExpression).name) === "spawn" &&
    (callee as ts.PropertyAccessExpression).expression.kind === SyntaxKind.Identifier &&
    identifierText((callee as ts.PropertyAccessExpression).expression as ts.Identifier) === "Bun";
  for (let i = 0; i < args.length; i++) {
    if (spawn && i === 1 && args[i].kind === SyntaxKind.ObjectLiteralExpression) {
      writeArg(list, i, ARG_LIST, writeArgList(0, ctx), ctx);
      continue;
    }
    writeExprArg(list, i, args[i], ctx, expr);
  }
  return list;
}

// Does this expression contain a call anywhere in its subtree? Arguments that
// do are rejected: a nested call would clobber the argument registers set so far.
function containsCall(node: ts.Node): boolean {
  let found = false;
  const visit = (n: ts.Node): void => {
    if (found) return;
    if (n.kind === SyntaxKind.CallExpression) { found = true; return; }
    n.forEachChild(visit);
  };
  node.forEachChild(visit);
  return found;
}

// Does this expression contain a division or modulo anywhere in its subtree?
// Both lower to `idiv`, which reads the implicit rdx:rax dividend and so
// clobbers rax (and rdx) as a side effect.
export function containsDivMod(node: ts.Node): boolean {
  let found = false;
  const visit = (n: ts.Node): void => {
    if (found) return;
    if (n.kind === SyntaxKind.BinaryExpression) {
      const op = binOpOf((n as ts.BinaryExpression).operatorToken.kind);
      if (op === BinOp.Div || op === BinOp.Mod) { found = true; return; }
    }
    n.forEachChild(visit);
  };
  visit(node);
  return found;
}

// Marshal one call argument into `reg`. Returns false (ting nothing) for
// anything we cannot materialise into a single register.
function arg(reg: number, arg: ts.Expression, ctx: CompilerContext, expr: Exprter): boolean {
  switch (arg.kind) {
    case SyntaxKind.NumericLiteral:
      movImm(reg, Number((arg as ts.NumericLiteral).text), ctx);
      return true;

    case SyntaxKind.Identifier: {
      const src = readNameId(readIntern(identifierText(arg as ts.Identifier), ctx), ctx);
      if (src === undefined) return false;
      if (src !== reg) movReg(reg, src, ctx);
      return true;
    }

    case SyntaxKind.ElementAccessExpression: {
      const index = bunArgIndex(arg);
      if (index === undefined) return false;
      bunArg(reg, index, ctx);
      return true;
    }

    case SyntaxKind.ParenthesizedExpression:
      return arg(reg, (arg as ts.ParenthesizedExpression).expression, ctx, expr);

    case SyntaxKind.PrefixUnaryExpression: {
      const ue = arg as ts.PrefixUnaryExpression;
      if (ue.operator !== SyntaxKind.MinusToken || ue.operand.kind !== SyntaxKind.NumericLiteral)
        return false;
      movImm(reg, -Number((ue.operand as ts.NumericLiteral).text), ctx);
      return true;
    }
  }

  // Computed expression: fine as long as it does not hide a nested call.
  if (containsCall(arg)) return false;
  return expr(reg, arg, ctx);
}

//  a call to a user-defined function: arguments into rdi/rsi/rdx/rcx/r8/r9,
// near `call rel32` (patched later), result in rax.
function evalUserCall(callExpr: ts.CallExpression, fi: number, ctx: CompilerContext, expr: Exprter): number | undefined {
  const args = callExpr.arguments;
  if (args.length > ARG_REGS.length) {
    warnUnsupported(callExpr, `functions support at most ${ARG_REGS.length} arguments`, ctx);
    return undefined;
  }

  for (let i = 0; i < args.length; i++) {
    if (!arg(ARG_REGS[i], args[i], ctx, expr)) {
      warnUnsupported(args[i], "function argument cannot be lowered", ctx);
      return undefined;
    }
  }

  recordCall(call(ctx), fi, ctx);
  return R_RAX;
}

// Lower the self-host CLI's small `['build', 'compile'].includes(Bun.argv[n])`
// check without allocating an array object. This intentionally accepts only
// literal strings and one argv operand so all bytes and branches are known.
function argvStringIncludes(callExpr: ts.CallExpression, ctx: CompilerContext): number | undefined {
  if (callExpr.arguments.length !== 1) return undefined;
  const callee = callExpr.expression as ts.PropertyAccessExpression;
  const values = (callee.expression as ts.ArrayLiteralExpression).elements;
  const argIndex = bunArgIndex(callExpr.arguments[0]);
  if (argIndex === undefined || values.some((value) =>
      value.kind !== SyntaxKind.StringLiteral && value.kind !== SyntaxKind.NoSubstitutionTemplateLiteral))
    return undefined;
  for (const value of values) {
    if ((value as ts.StringLiteral | ts.NoSubstitutionTemplateLiteral).text.includes("\0")) return undefined;
  }

  bunArg(R_R10, argIndex, ctx);
  const foundJumps: number[] = [];
  let missJumps: number[] = [];

  for (const value of values) {
    const text = (value as ts.StringLiteral | ts.NoSubstitutionTemplateLiteral).text;
    const id = writeIntern(text, ctx);
    const start = ctx.internStarts[id];
    const length = ctx.internLengths[id];
    for (let i = 0; i <= length; i++) {
      const expected = i === length ? 0 : ctx.internPool.getUint8(start + i);
      loadByte(R_R11, R_R10, i, ctx);
      cmp({ reg: R_R11 }, { imm: expected }, ctx);
      missJumps.push(jccFalse(cmpJccFalse(CmpOp.Eq), ctx));
    }
    movImm(R_RAX, 1, ctx);
    foundJumps.push(jmp(ctx));
    const nextValue = ctx.instructs.length;
    for (const jump of missJumps) patchJump(jump, nextValue, ctx);
    missJumps = [];
  }

  movImm(R_RAX, 0, ctx);
  const done = ctx.instructs.length;
  for (const jump of foundJumps) patchJump(jump, done, ctx);
  return R_RAX;
}

function runtimeStringRegister(expr: ts.Expression, ctx: CompilerContext): number | undefined {
  const argvIndex = bunArgIndex(expr);
  if (argvIndex !== undefined) {
    bunArg(R_RAX, argvIndex, ctx);
    return R_RAX;
  }
  if (expr.kind === SyntaxKind.Identifier) {
    const name = identifierText(expr as ts.Identifier);
    const id = readIntern(name, ctx);
    if (id !== -1 && ctx.runtimeStringVars[id]) return readNameArg(name, ctx);
  }
  return undefined;
}

export function evalCall(callExpr: ts.CallExpression, ctx: CompilerContext, expr: Exprter): number | undefined {
  const callee = callExpr.expression;

  if (callee.kind === SyntaxKind.PropertyAccessExpression) {
    const access = callee as ts.PropertyAccessExpression;
    if (access.expression.kind === SyntaxKind.Identifier &&
        identifierText(access.expression as ts.Identifier) === "Math" &&
        access.name.kind === SyntaxKind.Identifier && identifierText(access.name) === "max") {
      if (!resolveMember("Math", "max", ctx)) {
        warnUnsupported(callee, "API Math.max() is not implemented or its plugin is disabled", ctx);
        return undefined;
      }
      for (const arg of callExpr.arguments) {
        if (typeofExpression(arg, ctx) !== "number")
          throw new TypeError("Math.max arguments must be numeric expressions");
      }
      return maxExpressions(callExpr.arguments, ctx, expr, evalCall);
    }

  }

  // fn(...) where fn is declared in this file
  if (callee.kind === SyntaxKind.Identifier) {
    const fi = funcIndex(identifierText(callee as ts.Identifier), ctx);
    if (fi !== -1) return evalUserCall(callExpr, fi, ctx, expr);
  }

  if (callee.kind === SyntaxKind.PropertyAccessExpression) {
    const property = callee as ts.PropertyAccessExpression;
    if (property.name.kind === SyntaxKind.Identifier && identifierText(property.name) === "includes" &&
        property.expression.kind === SyntaxKind.ArrayLiteralExpression) {
      const result = argvStringIncludes(callExpr, ctx);
      if (result !== undefined) return result;
      warnUnsupported(callee, "Array.includes() requires a literal string array and Bun.argv[n]", ctx);
      return undefined;
    }
  }

  if (callee.kind === SyntaxKind.PropertyAccessExpression) {
    const property = callee as ts.PropertyAccessExpression;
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
        ? stringEndsWith(R_RAX, property.expression, callExpr.arguments[0], ctx)
        : stringIncludes(R_RAX, property.expression, callExpr.arguments[0], ctx);
      if (folded) return R_RAX;

      const receiver = runtimeStringRegister(property.expression, ctx);
      const lowered = receiver === undefined ? false : method === "endsWith"
        ? cStringEndsWith(R_RAX, receiver, needle, ctx)
        : cStringIncludes(R_RAX, receiver, needle, ctx);
      if (lowered) return R_RAX;
      warnUnsupported(callee, `String.${method}() receiver must be compile-time or runtime C string`, ctx);
      return undefined;
    }
  }

  const args = resolveArgList(callExpr, ctx, expr);
  switch (callee.kind) {
    // module.method(...)
    case SyntaxKind.PropertyAccessExpression: {
      const pa = callee as ts.PropertyAccessExpression;
      // blob.method(...) — Blob surface; unaccommodated members become a no-op.
      if (pa.expression.kind === SyntaxKind.Identifier) {
        const receiver = identifierText(pa.expression as ts.Identifier);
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
      const mod = identifierText(pa.expression as ts.Identifier);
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
    case SyntaxKind.Identifier: {
      // importedFn(...)
      const name = identifierText(callee as ts.Identifier);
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
    default:
      warnUnsupported(callee, "this call target is not supported", ctx);
      return undefined;
  }
}
