import { SyntaxKind } from "../parser/syntax";
import { addWarning } from "../diagnostic";
import { NAME_VAR_COUNT, internTextEquals, readQualifiedInternId, isNameVarRegister, nameVarRegister, readIntern, readInternText, readNameLocation, readNameId, readNumericConstant, writeIntern } from "../name";
import { ARG_ARGV_INDEX, ARG_ARRAY, ARG_OBJECT, ARG_BYTE_BUFFER, ARG_TYPED_BUFFER, ARG_CSTRING_REGISTER, ARG_FLOAT_REGISTER, ARG_LIST, ARG_NUMBER, ARG_REGISTER, ARG_STRING, readU32, writeArg, writeArgList } from "./args";
import { resolveMember } from "../plugin";
import { ARRAY_BUFFER_KIND, DATA_VIEW_KIND, apiModuleForKind, clearApiResult } from "./builtin-values";
import { isStringValue } from "./eval-predicates";
import { movImm, movReg, popReg, pushReg } from "./control-flow";
import type { AstTable } from "../parser/ast";
import { astLiteralText, astNameId, astTextEquals } from "./ast-text";
import { identifierTextForId } from "../parser/ast";
import { numericLiteralValue } from "../parser/ast";
import type { CompilerContext } from "./context";
import { ARG_REG_COUNT, funcIndexById } from "./functions";
import { loadNameLocation } from "./local-storage";
import { evalSourceString, getBuffer, getBufferById, bufferSize } from "./tables";
import { tableTypeof } from "./call-types";
import { expandSourceCallArguments } from "./call-spread";

type TableExpressionEvaluator = (dest: number, table: AstTable, ctx: CompilerContext, index: number) => boolean;
type NamespaceFunctionResolver = (table: AstTable, receiver: number, property: number, ctx: CompilerContext) => number;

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

function writeIdentifierBufferArg(list: number, argIndex: number, id: number, ctx: CompilerContext): boolean {
  if (ctx.arrayVars[id] === ARRAY_BUFFER_KIND || ctx.arrayVars[id] === DATA_VIEW_KIND) {
    if (ctx.bufferSizes[id] !== 1 || ctx.bufferLengths[id] === undefined) return false;
    writeArg(list, argIndex, ARG_BYTE_BUFFER, id, ctx);
    return true;
  }
  const buffer = getBufferById(id, ctx);
  if (buffer === -1) return false;
  const size = bufferSize(buffer, ctx);
  if (ctx.bufferLengths[buffer] === undefined) return false;
  if (size === 1) {
    // A stack-backed local buffer has metadata but no permanent name register.
    // Let register-argument lowering load its address into a scratch register.
    const register = readNameId(buffer, ctx);
    if (!isNameVarRegister(register ?? -1)) return false;
    writeArg(list, argIndex, ARG_BYTE_BUFFER, buffer, ctx);
  } else {
    // Byte arrays travel through ARG_ARRAY, not the generic typed-buffer ABI.
    if (size === 8 && ctx.arrayVars[buffer] === 1) return false;
    writeArg(list, argIndex, ARG_TYPED_BUFFER, buffer, ctx);
  }
  return true;
}

function writeIdentifierRuntimeStringArg(
  list: number, argIndex: number, id: number, ctx: CompilerContext,
): boolean {
  if (id < 0 || !ctx.runtimeStringVars[id]) return false;
  const reg = ctx.localNames === null ? readNameId(id, ctx) : undefined;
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
  list: number, argIndex: number, id: number, ctx: CompilerContext,
  savedRegisters: number[],
): boolean {
  const reg = ctx.localNames === null ? readNameId(id, ctx) : undefined;
  if (reg !== undefined) {
    writeArg(list, argIndex, ctx.runtimeStringVars[id] === 1 ? ARG_CSTRING_REGISTER :
      ctx.floatVars[id] ? ARG_FLOAT_REGISTER : ARG_REGISTER, reg, ctx);
    return true;
  }
  const location = readNameLocation(id, ctx);
  if (!location || savedRegisters.length >= NAME_VAR_COUNT - 1) return false;
  if (location.kind === "global" && location.register !== undefined) {
    writeArg(list, argIndex, ctx.runtimeStringVars[id] === 1 ? ARG_CSTRING_REGISTER :
      ctx.floatVars[id] ? ARG_FLOAT_REGISTER : ARG_REGISTER, location.register, ctx);
    return true;
  }
  const scratch = nameVarRegister(savedRegisters.length);
  pushReg(scratch, ctx);
  savedRegisters.push(scratch);
  loadNameLocation(scratch, location, ctx.functionFrame ?? undefined, ctx);
  writeArg(list, argIndex, ctx.runtimeStringVars[id] === 1 ? ARG_CSTRING_REGISTER :
    ctx.floatVars[id] ? ARG_FLOAT_REGISTER : ARG_REGISTER, scratch, ctx);
  return true;
}

function writeIdentifierArgById(
  list: number, argIndex: number, id: number, ctx: CompilerContext, savedRegisters: number[],
): boolean {
  if (writeIdentifierConstantArg(list, argIndex, id, ctx)) return true;
  if (writeIdentifierArrayArg(list, argIndex, id, ctx)) return true;
  if (writeIdentifierObjectArg(list, argIndex, id, ctx)) return true;
  if (writeIdentifierBufferArg(list, argIndex, id, ctx)) return true;
  if (writeIdentifierRuntimeStringArg(list, argIndex, id, ctx)) return true;
  if (writeIdentifierStringArg(list, argIndex, id, ctx)) return true;
  return writeIdentifierRegisterArg(list, argIndex, id, ctx, savedRegisters);
}

function writeNumberArg(list: number, argIndex: number, value: number, ctx: CompilerContext): boolean {
  if (!Number.isFinite(value)) return false;
  writeArg(list, argIndex, ARG_NUMBER, value, ctx);
  return true;
}

function writeTypeofArg(list: number, argIndex: number, table: AstTable, index: number, ctx: CompilerContext): boolean {
  // TypeOfExpression is represented by a keyword child followed by the
  // operand. Classify directly from the native AST without reparsing source.
  let operand = table.firstChildren[index];
  if (operand !== -1 && (table.kinds[operand] === SyntaxKind.TypeOfKeyword ||
      astTextEquals(table, operand, "typeof")))
    operand = table.nextSiblings[operand];
  if (operand === -1) return false;

  const operandId = table.kinds[operand] === SyntaxKind.Identifier
    ? astNameId(table, operand, ctx) : -1;
  const type = operandId >= 0 && ctx.runtimeStringVars[operandId] === 1
    ? "string"
    : tableTypeof(table, operand, ctx);
  if (type === undefined) return false;

  writeArg(list, argIndex, ARG_STRING, writeIntern(type, ctx), ctx);
  return true;
}

function tableArgvIndex(table: AstTable, index: number): number | undefined {
  const base = table.firstChildren[index];
  if (table.kinds[base] !== SyntaxKind.PropertyAccessExpression ||
      astTextEquals(table, table.firstChildren[base], "Bun") !== true ||
      astTextEquals(table, table.nextSiblings[table.firstChildren[base]], "argv") !== true ||
      table.kinds[table.nextSiblings[base]] !== SyntaxKind.NumericLiteral) return undefined;
  const argvIndex = numericLiteralValue(table, table.nextSiblings[base]);
  return Number.isSafeInteger(argvIndex) && argvIndex >= 2 ? argvIndex : undefined;
}

function countArrayElements(table: AstTable, index: number): number {
  let count = 0;
  for (let el = table.firstChildren[index]; el !== -1; el = table.nextSiblings[el]) count++;
  return count;
}

function writeArrayElements(
  childList: number, table: AstTable, index: number, ctx: CompilerContext,
  savedRegisters: number[], evaluate: TableExpressionEvaluator,
): boolean {
  let i = 0;
  for (let el = table.firstChildren[index]; el !== -1; el = table.nextSiblings[el]) {
    if (!writeSourceArg(childList, i, table, el, ctx, savedRegisters, evaluate)) return false;
    i++;
  }
  return true;
}

function writeArrayArg(
  list: number, argIndex: number, table: AstTable, index: number, ctx: CompilerContext,
  savedRegisters: number[], evaluate: TableExpressionEvaluator,
): boolean {
  const childList = writeArgList(countArrayElements(table, index), ctx);
  if (!writeArrayElements(childList, table, index, ctx, savedRegisters, evaluate)) return false;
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
  const kind = table.kinds[index];
  const staticString = evalSourceString(table, index, ctx);
  if (staticString !== undefined) {
    writeArg(list, argIndex, ARG_STRING, writeIntern(staticString, ctx), ctx);
    return true;
  }
  if (kind === SyntaxKind.TypeOfExpression) return writeTypeofArg(list, argIndex, table, index, ctx);
  if (kind === SyntaxKind.StringLiteral) {
    writeArg(list, argIndex, ARG_STRING, writeIntern(astLiteralText(table, index), ctx), ctx);
    return true;
  }
  if (kind === SyntaxKind.TrueKeyword || kind === SyntaxKind.FalseKeyword)
    return writeNumberArg(list, argIndex, kind === SyntaxKind.TrueKeyword ? 1 : 0, ctx);
  if (table.kinds[index] === SyntaxKind.NumericLiteral) return writeNumberArg(list, argIndex, numericLiteralValue(table, index), ctx);
  if (table.kinds[index] === SyntaxKind.Identifier) {
    const id = astNameId(table, index, ctx);
    if (writeIdentifierArgById(list, argIndex, id, ctx, savedRegisters)) return true;
    const location = readNameLocation(id, ctx);
    if (!location || savedRegisters.length >= ARG_REG_COUNT) return false;
    const register = nameVarRegister(savedRegisters.length);
    pushReg(register, ctx);
    savedRegisters.push(register);
    loadNameLocation(register, location, ctx.functionFrame ?? undefined, ctx);
    writeArg(list, argIndex, ARG_REGISTER, register, ctx);
    return true;
  }
  if (table.kinds[index] === SyntaxKind.ElementAccessExpression && writeSourceArgv(list, argIndex, table, index, ctx)) return true;
  if (table.kinds[index] === SyntaxKind.ArrayLiteralExpression)
    return writeArrayArg(list, argIndex, table, index, ctx, savedRegisters, evaluate);
  if ((table.kinds[index] === SyntaxKind.ConditionalExpression ||
       table.kinds[index] === SyntaxKind.CallExpression ||
       table.kinds[index] === SyntaxKind.BinaryExpression ||
       table.kinds[index] === SyntaxKind.PrefixUnaryExpression ||
       table.kinds[index] === SyntaxKind.PropertyAccessExpression ||
       table.kinds[index] === SyntaxKind.ElementAccessExpression ||
       table.kinds[index] === SyntaxKind.NewExpression) &&
      savedRegisters.length < NAME_VAR_COUNT - 1) {
    const register = nameVarRegister(savedRegisters.length);
    pushReg(register, ctx);
    savedRegisters.push(register);
    if (!evaluate(register, table, ctx, index)) {
      savedRegisters.pop();
      popReg(register, ctx);
      return false;
    }
    writeArg(list, argIndex, isStringValue(table, index, ctx) ? ARG_CSTRING_REGISTER : ARG_REGISTER, register, ctx);
    return true;
  }
  return false;
}

function buildSourceCallArguments(
  table: AstTable, callee: number, ctx: CompilerContext, evaluate: TableExpressionEvaluator,
  receiver = -1, firstArgument?: number,
): SourceCallArguments | undefined {
  let argument = firstArgument === undefined ? table.nextSiblings[callee] : firstArgument;
  if (firstArgument === undefined) {
    while (argument !== -1 &&
        (table.kinds[argument] === SyntaxKind.TypeReference ||
         table.kinds[argument] === SyntaxKind.TypeArgument))
      argument = table.nextSiblings[argument];
  }
  const expanded = expandSourceCallArguments(table, argument);
  if (expanded === undefined) {
    addWarning(ctx, `source call at byte ${table.starts[callee]} uses a spread argument that is not a static array literal`);
    return undefined;
  }
  const argumentsList = receiver < 0 ? expanded : [receiver, ...expanded];
  const args = writeArgList(argumentsList.length, ctx);
  const savedRegisters: number[] = [];
  for (let argIndex = 0; argIndex < argumentsList.length; argIndex++) {
    const arg = argumentsList[argIndex];
    if (!writeSourceArg(args, argIndex, table, arg, ctx, savedRegisters, evaluate)) {
      for (let i = savedRegisters.length - 1; i >= 0; i--) popReg(savedRegisters[i], ctx);
      addWarning(ctx, `source call argument at byte ${table.starts[arg]} (kind ${table.kinds[arg]}) cannot be lowered`);
      return undefined;
    }
  }
  return { list: args, savedRegisters };
}

type SourceCallEmitter = (args: number, ctx: CompilerContext) => any;
type SourceCallResolution = { name?: string; nameId: number; member: SourceCallEmitter | undefined; receiver?: number };

function newExpressionModuleName(table: AstTable, index: number, ctx: CompilerContext): string | undefined {
  if (index < 0 || table.kinds[index] !== SyntaxKind.NewExpression) return undefined;
  const first = table.firstChildren[index];
  const call = first >= 0 && table.kinds[first] === SyntaxKind.CallExpression ? first : -1;
  const constructor = call >= 0 ? table.firstChildren[call] : first;
  if (constructor < 0 || table.kinds[constructor] !== SyntaxKind.Identifier) return undefined;
  const nameId = astNameId(table, constructor, ctx);
  return nameId < 0 ? undefined : readInternText(nameId, ctx);
}

function resolveSourceCall(
  sourceTable: AstTable, callee: number, ctx: CompilerContext,
  resolveNamespaceFunction: NamespaceFunctionResolver,
): SourceCallResolution | undefined {
  if (sourceTable.kinds[callee] === SyntaxKind.PropertyAccessExpression) {
    const receiver = sourceTable.firstChildren[callee];
    const property = receiver < 0 ? -1 : sourceTable.nextSiblings[receiver];
    if (receiver < 0 || property < 0) return undefined;

    let moduleName: string | undefined;
    let receiverId = -1;
    let receiverArgument = -1;
    if (sourceTable.kinds[receiver] === SyntaxKind.Identifier) {
      receiverId = astNameId(sourceTable, receiver, ctx);
      moduleName = receiverId >= 0
        ? apiModuleForKind(ctx.arrayVars[receiverId] ?? 0)
        : undefined;
      if (moduleName !== undefined) {
        receiverArgument = receiver;
      } else {
        if (resolveNamespaceFunction(sourceTable, receiver, property, ctx) !== -1) return undefined;
        moduleName = readInternText(receiverId, ctx) ??
          identifierTextForId(sourceTable.nameIds[receiver]) ?? String(receiverId);
      }
    } else if (sourceTable.kinds[receiver] === SyntaxKind.NewExpression) {
      moduleName = newExpressionModuleName(sourceTable, receiver, ctx);
      if (moduleName === undefined) return undefined;
      receiverId = writeIntern(moduleName, ctx);
      receiverArgument = receiver;
    } else {
      addWarning(ctx, `plugin call receiver at byte ${sourceTable.starts[receiver]} is not an identifier`);
      return undefined;
    }

    const memberId = astNameId(sourceTable, property, ctx);
    const memberName = readInternText(memberId, ctx) ??
      identifierTextForId(sourceTable.nameIds[property]) ?? String(memberId);
    const name = `${moduleName}.${memberName}`;
    if (receiverArgument >= 0) {
      return {
        name,
        nameId: readIntern(name, ctx),
        member: resolveMember(moduleName, memberName, ctx),
        receiver: receiverArgument,
      };
    }

    const nameId = readQualifiedInternId(receiverId, memberId, ctx);
    const importedMember = nameId >= 0 && ctx.imports.includes(nameId)
      ? ctx.builtins[nameId] as SourceCallEmitter | undefined
      : undefined;
    if (importedMember !== undefined) return { nameId, member: importedMember };

    const fallbackId = nameId >= 0 ? nameId : readIntern(name, ctx);
    const fallbackMember = fallbackId >= 0 && ctx.imports.includes(fallbackId)
      ? ctx.builtins[fallbackId] as SourceCallEmitter | undefined
      : undefined;
    return {
      name,
      nameId: fallbackId,
      member: fallbackMember ?? resolveMember(moduleName, memberName, ctx),
    };
  }
  if (sourceTable.kinds[callee] === SyntaxKind.Identifier) {
    const id = astNameId(sourceTable, callee, ctx);
    if (funcIndexById(id, ctx) !== -1) return undefined;
    if (id < 0 || !ctx.imports.includes(id)) {
      const name = readInternText(id, ctx) ?? identifierTextForId(sourceTable.nameIds[callee]) ?? String(id);
      addWarning(ctx, `plugin function "${name}" is not registered as an import`);
      return undefined;
    }
    return { nameId: id, member: ctx.builtins[id] as SourceCallEmitter | undefined };
  }
  addWarning(ctx, `plugin call callee at byte ${sourceTable.starts[callee]} (kind ${sourceTable.kinds[callee]}) is not supported`);
  return undefined;
}

function invokeSourceMember(
  table: AstTable, callee: number, ctx: CompilerContext,
  resolved: SourceCallResolution,
  evaluate: TableExpressionEvaluator,
): boolean {
  const built = buildSourceCallArguments(table, callee, ctx, evaluate, resolved.receiver ?? -1);
  if (built === undefined) return false;
  const previousSavedRegisters = ctx.runtimeExceptionSavedRegisters;
  ctx.runtimeExceptionSavedRegisters = built.savedRegisters;
  try {
    clearApiResult(ctx);
    ctx.sourceCallResult = resolved.member!(built.list, ctx);
  } finally {
    ctx.runtimeExceptionSavedRegisters = previousSavedRegisters;
  }
  for (let i = built.savedRegisters.length - 1; i >= 0; i--)
    popReg(built.savedRegisters[i], ctx);
  return true;
}

export function pluginCall(
  dest: number, table: AstTable, callee: number, ctx: CompilerContext, statement: boolean,
  evaluate: TableExpressionEvaluator, resolveNamespaceFunction: NamespaceFunctionResolver,
): boolean {
  const resolved = resolveSourceCall(table, callee, ctx, resolveNamespaceFunction);
  if (!resolved) return false;
  if (!resolved.member) {
    const name = resolved.name ?? readInternText(resolved.nameId, ctx) ?? String(resolved.nameId);
    addWarning(ctx, `plugin function "${name}" has no registered emitter`);
    return false;
  }
  ctx.sourceCallResult = undefined;
  if (internTextEquals(resolved.nameId, "Array.isArray", ctx)) {
    const expression = table.owners[callee];
    const node = expression >= 0 ? expression : callee;
    const fileName = (table as AstTable & { fileName?: string }).fileName ?? "<unknown source>";
    ctx.sourcePluginCallDebug = `${fileName}:byte ${table.starts[callee]}: node ${table.kinds[node]}`;
  }
  if (!invokeSourceMember(table, callee, ctx, resolved, evaluate)) return false;
  if (typeof ctx.sourceCallResult === "number" && ctx.sourceCallResult !== dest)
    movReg(dest, ctx.sourceCallResult, ctx);
  return typeof ctx.sourceCallResult === "number" || statement;
}

// Lower a source AST call through a registered plugin emitter. The callee and
// arguments remain indexes into the native AST table.


function newExpressionCallee(table: AstTable, index: number): number {
  if (index < 0 || table.kinds[index] !== SyntaxKind.NewExpression) return -1;
  const first = table.firstChildren[index];
  const call = first >= 0 && table.kinds[first] === SyntaxKind.CallExpression ? first : -1;
  return call >= 0 ? table.firstChildren[call] : first;
}

export function pluginConstruct(
  dest: number, table: AstTable, index: number, ctx: CompilerContext,
  evaluate: TableExpressionEvaluator,
): boolean {
  const callee = newExpressionCallee(table, index);
  if (callee < 0 || table.kinds[callee] !== SyntaxKind.Identifier) return false;
  const moduleNameId = astNameId(table, callee, ctx);
  const moduleName = moduleNameId < 0 ? undefined : readInternText(moduleNameId, ctx);
  if (moduleName === undefined) return false;
  const emitter = resolveMember(moduleName, "constructor", ctx);
  if (emitter === undefined) return false;

  let firstArgument = table.nextSiblings[callee];
  while (firstArgument !== -1 &&
      (table.kinds[firstArgument] === SyntaxKind.TypeReference ||
       table.kinds[firstArgument] === SyntaxKind.TypeArgument))
    firstArgument = table.nextSiblings[firstArgument];
  const built = buildSourceCallArguments(table, callee, ctx, evaluate, -1, firstArgument);
  if (built === undefined) return false;
  const previousSavedRegisters = ctx.runtimeExceptionSavedRegisters;
  ctx.runtimeExceptionSavedRegisters = built.savedRegisters;
  try {
    clearApiResult(ctx);
    ctx.sourceCallResult = emitter(built.list, ctx);
  } finally {
    ctx.runtimeExceptionSavedRegisters = previousSavedRegisters;
  }
  for (let i = built.savedRegisters.length - 1; i >= 0; i--)
    popReg(built.savedRegisters[i], ctx);
  if (typeof ctx.sourceCallResult !== "number") return false;
  if (ctx.sourceCallResult !== dest) movReg(dest, ctx.sourceCallResult, ctx);
  return true;
}

export function pluginProperty(
  dest: number, table: AstTable, index: number, ctx: CompilerContext,
  evaluate: TableExpressionEvaluator,
): boolean {
  const receiver = table.firstChildren[index];
  const property = receiver < 0 ? -1 : table.nextSiblings[receiver];
  if (receiver < 0 || property < 0 || table.kinds[receiver] !== SyntaxKind.Identifier)
    return false;
  const id = astNameId(table, receiver, ctx);
  const moduleName = id < 0 ? undefined : apiModuleForKind(ctx.arrayVars[id] ?? 0);
  if (moduleName === undefined) return false;
  const memberId = astNameId(table, property, ctx);
  const memberName = memberId < 0 ? undefined : readInternText(memberId, ctx);
  if (memberName === undefined) return false;
  const emitter = resolveMember(moduleName, memberName, ctx);
  if (emitter === undefined) return false;

  const args = writeArgList(1, ctx);
  const savedRegisters: number[] = [];
  if (!writeSourceArg(args, 0, table, receiver, ctx, savedRegisters, evaluate)) {
    for (let i = savedRegisters.length - 1; i >= 0; i--) popReg(savedRegisters[i], ctx);
    return false;
  }
  const previousSavedRegisters = ctx.runtimeExceptionSavedRegisters;
  ctx.runtimeExceptionSavedRegisters = savedRegisters;
  try {
    clearApiResult(ctx);
    ctx.sourceCallResult = emitter(args, ctx);
  } finally {
    ctx.runtimeExceptionSavedRegisters = previousSavedRegisters;
  }
  for (let i = savedRegisters.length - 1; i >= 0; i--) popReg(savedRegisters[i], ctx);
  if (typeof ctx.sourceCallResult !== "number") return false;
  if (ctx.sourceCallResult !== dest) movReg(dest, ctx.sourceCallResult, ctx);
  return true;
}
