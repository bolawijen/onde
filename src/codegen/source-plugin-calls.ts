import { SyntaxKind } from "../parser/syntax";
import { addWarning } from "../diagnostic";
import { NAME_VAR_COUNT, internTextEquals, readQualifiedInternId, isNameVarRegister, nameVarRegister, readIntern, readInternText, readNameLocation, readNameId, readNumericConstant, writeIntern } from "../name";
import { ARG_ARGV_INDEX, ARG_ARRAY, ARG_OBJECT, ARG_BYTE_BUFFER, ARG_TYPED_BUFFER, ARG_CSTRING_REGISTER, ARG_FLOAT_REGISTER, ARG_LIST, ARG_NUMBER, ARG_REGISTER, ARG_STRING, readU32, writeArg, writeArgList } from "./args";
import { resolveMember } from "../plugin";
import { movImm, movReg, popReg, pushReg } from "./control-flow";
import type { AstTable } from "../parser/ast";
import { astText, astNameId, astTextEquals } from "./ast-text";
import type { CompilerContext } from "./context";
import { ARG_REG_COUNT, funcIndexById } from "./functions";
import { loadNameLocation } from "./local-storage";
import { evalSourceString, getBuffer, getBufferById, bufferSize } from "./tables";
import { tableTypeof, typeofExpression } from "./call-types";
import * as ts from "typescript";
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
  const buffer = getBufferById(id, ctx);
  if (buffer === -1) return false;
  const size = bufferSize(buffer, ctx);
  if (size === 1) {
    // A stack-backed local buffer has metadata but no permanent name register.
    // Let register-argument lowering load its address into a scratch register.
    const register = readNameId(buffer, ctx);
    if (!isNameVarRegister(register ?? -1)) return false;
    writeArg(list, argIndex, ARG_BYTE_BUFFER, buffer, ctx);
  } else writeArg(list, argIndex, ARG_TYPED_BUFFER, buffer, ctx);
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

function writeNumberArg(list: number, argIndex: number, text: string, ctx: CompilerContext): boolean {
  const value = Number(text.replaceAll("_", ""));
  if (!Number.isFinite(value)) return false;
  writeArg(list, argIndex, ARG_NUMBER, value, ctx);
  return true;
}

function sourceInitializerTypeof(table: AstTable, name: string, ctx: CompilerContext): string | undefined {
  const pending: number[] = [];
  for (let child = table.firstChildren[0]; child !== -1; child = table.nextSiblings[child])
    pending.push(child);
  while (pending.length) {
    const node = pending.pop()!;
    if (table.kinds[node] === SyntaxKind.VariableDeclaration) {
      const nameNode = table.firstChildren[node];
      const initializer = nameNode === -1 ? -1 : table.nextSiblings[nameNode];
      if (nameNode !== -1 && initializer !== -1 && astText(table, nameNode) === name) {
        const result = tableTypeof(table, initializer, ctx);
        return result === "undefined" ? undefined : result;
      }
    }
    for (let child = table.firstChildren[node]; child !== -1; child = table.nextSiblings[child])
      pending.push(child);
  }
  return undefined;
}

function writeTypeofArg(list: number, argIndex: number, table: AstTable, index: number, ctx: CompilerContext): boolean {
  // TypeOfExpression keeps the typeof keyword as its first source-table child.
  // Pass the operand, not the keyword token, to the type classifier.
  let operand = table.firstChildren[index];
  if (operand !== -1 && (table.kinds[operand] === SyntaxKind.TypeOfKeyword ||
      astTextEquals(table, operand, "typeof") === true))
    operand = table.nextSiblings[operand];
  const runtimeStringId = operand !== -1 && table.kinds[operand] === SyntaxKind.Identifier
    ? astNameId(table, operand, ctx) : -1;
  let type = runtimeStringId !== -1 && ctx.runtimeStringVars[runtimeStringId] === 1
    ? "string" : tableTypeof(table, operand, ctx);
  // Check both the operand node and its complete TypeOfExpression source span.
  const operandSource = operand === -1 ? "" : astText(table, operand).trim();
  const sourceText = astText(table, index).trim();
  const candidateNames = [operandSource, sourceText.startsWith("typeof") ? sourceText.slice(6).trim() : ""];
  // Resolve tracked runtime strings by their interned names as well. The
  // source-table child span can include the keyword, so its child identifier
  // is not always a reliable lookup key.
  for (let id = 0; id < ctx.runtimeStringVars.length; id++) {
    if (ctx.runtimeStringVars[id] !== 1) continue;
    const name = readInternText(id, ctx);
    if (name !== undefined && candidateNames.includes(name)) {
      type = "string";
      break;
    }
  }
  for (const candidate of candidateNames) {
    if (!candidate || !/^[A-Za-z_$][\w$]*$/.test(candidate)) continue;
    const id = readIntern(candidate, ctx);
    if (id !== -1 && ctx.runtimeStringVars[id] === 1) {
      type = "string";
      break;
    }
  }
  // Some source-table TypeOfExpression nodes include the keyword in their
  // child span. Resolve the exact operand span as a fallback before giving up.
  if (type === undefined) {
    const source = astText(table, index);
    const operandText = source.replace(/^typeof\s+/, "").trim();
    const normalizedOperand = operandText.replace(/[()\s]/g, "");
    if (/^[A-Za-z_$][\w$]*$/.test(normalizedOperand)) {
      const id = readIntern(normalizedOperand, ctx);
      if (id !== -1 && ctx.runtimeStringVars[id]) type = "string";
    }
    for (let candidate = 0; type === undefined && candidate < table.kinds.length; candidate++) {
      if (candidate === index) continue;
      const candidateText = astText(table, candidate).trim();
      if (!candidateText || !operandText.includes(candidateText)) continue;
      const candidateKind = table.kinds[candidate];
      if (candidateKind !== SyntaxKind.ConditionalExpression &&
          candidateKind !== SyntaxKind.Identifier &&
          candidateKind !== SyntaxKind.TemplateExpression &&
          candidateKind !== SyntaxKind.CallExpression) continue;
      type = tableTypeof(table, candidate, ctx);
    }
  }
  {
    const source = astText(table, index);
    const parsed = ts.createSourceFile("typeof-argument.ts", `const __value = (${source});`, ts.ScriptTarget.Latest, true);
    const statement = parsed.statements[0];
    if (statement && ts.isVariableStatement(statement)) {
      const initializer = statement.declarationList.declarations[0]?.initializer;
      let expression: ts.Expression | undefined = initializer;
      while (expression && ts.isParenthesizedExpression(expression))
        expression = expression.expression;
      if (expression && ts.isTypeOfExpression(expression)) {
        let parsedType = typeofExpression(expression.expression, ctx);
        if (ts.isIdentifier(expression.expression)) {
          const operandId = readIntern(expression.expression.text, ctx);
          if (operandId !== -1 && ctx.runtimeStringVars[operandId] === 1) parsedType = "string";
          // A runtime string classification is authoritative; an earlier
          // initializer inference must not overwrite the variable's tracked type.
          if (parsedType !== "string") {
            const initializerType = sourceInitializerTypeof(table, expression.expression.text, ctx);
            if (initializerType !== undefined) parsedType = initializerType;
          }
        }
        if (parsedType !== undefined && parsedType !== "undefined") type = parsedType;
      }
    }
  }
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
  const argvIndex = Number(astText(table, table.nextSiblings[base]));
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
    writeArg(list, argIndex, ARG_STRING, writeIntern(astText(table, index).slice(1, -1), ctx), ctx);
    return true;
  }
  if (table.kinds[index] === SyntaxKind.NumericLiteral) return writeNumberArg(list, argIndex, astText(table, index), ctx);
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
       table.kinds[index] === SyntaxKind.ElementAccessExpression) &&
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
): SourceCallArguments | undefined {
  const argumentsList = expandSourceCallArguments(table, table.nextSiblings[callee]);
  if (argumentsList === undefined) {
    addWarning(ctx, `source call at byte ${table.starts[callee]} uses a spread argument that is not a static array literal`);
    return undefined;
  }
  const args = writeArgList(argumentsList.length, ctx);
  const savedRegisters: number[] = [];
  for (let argIndex = 0; argIndex < argumentsList.length; argIndex++) {
    const arg = argumentsList[argIndex];
    if (!writeSourceArg(args, argIndex, table, arg, ctx, savedRegisters, evaluate)) {
      for (let i = savedRegisters.length - 1; i >= 0; i--) popReg(savedRegisters[i], ctx);
      addWarning(ctx, `source call argument at byte ${table.starts[arg]} (kind ${table.kinds[arg]}, text "${astText(table, arg)}") cannot be lowered`);
      return undefined;
    }
  }
  return { list: args, savedRegisters };
}

type SourceCallEmitter = (args: number, ctx: CompilerContext) => any;
type SourceCallResolution = { name?: string; nameId: number; member: SourceCallEmitter | undefined };

function resolveSourceCall(sourceTable: AstTable, callee: number, ctx: CompilerContext, resolveNamespaceFunction: NamespaceFunctionResolver): SourceCallResolution | undefined {
  if (sourceTable.kinds[callee] === SyntaxKind.PropertyAccessExpression) {
    const receiver = sourceTable.firstChildren[callee];
    if (sourceTable.kinds[receiver] !== SyntaxKind.Identifier) {
      addWarning(ctx, `plugin call receiver at byte ${sourceTable.starts[receiver]} is not an identifier`);
      return undefined;
    }
    const property = sourceTable.nextSiblings[receiver];
    if (resolveNamespaceFunction(sourceTable, receiver, property, ctx) !== -1) return undefined;
    const receiverId = astNameId(sourceTable, receiver, ctx);
    const memberId = astNameId(sourceTable, property, ctx);
    const nameId = readQualifiedInternId(receiverId, memberId, ctx);
    const importedMember = nameId >= 0 && ctx.imports.includes(nameId)
      ? ctx.builtins[nameId] as SourceCallEmitter | undefined
      : undefined;
    if (importedMember !== undefined) return { nameId, member: importedMember };

    const moduleName = readInternText(receiverId, ctx) ?? astText(sourceTable, receiver);
    const memberName = readInternText(memberId, ctx) ?? astText(sourceTable, property);
    const name = `${moduleName}.${memberName}`;
    const fallbackId = nameId >= 0 ? nameId : readIntern(name, ctx);
    const importedMember = fallbackId >= 0 && ctx.imports.includes(fallbackId)
      ? ctx.builtins[fallbackId] as SourceCallEmitter | undefined
      : undefined;
    return {
      name,
      nameId: fallbackId,
      member: importedMember ?? resolveMember(moduleName, memberName, ctx),
    };
  }
  if (sourceTable.kinds[callee] === SyntaxKind.Identifier) {
    const id = astNameId(sourceTable, callee, ctx);
    if (funcIndexById(id, ctx) !== -1) return undefined;
    if (id < 0 || !ctx.imports.includes(id)) {
      const name = astText(sourceTable, callee);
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
  const built = buildSourceCallArguments(table, callee, ctx, evaluate);
  if (built === undefined) return false;
  const previousCleanup = ctx.runtimeExceptionCleanup;
  ctx.runtimeExceptionCleanup = () => {
    for (let i = built.savedRegisters.length - 1; i >= 0; i--)
      popReg(built.savedRegisters[i], ctx);
  };
  try {
    ctx.sourceCallResult = resolved.member!(built.list, ctx);
  } finally {
    ctx.runtimeExceptionCleanup = previousCleanup;
  }
  for (let i = built.savedRegisters.length - 1; i >= 0; i--)
    popReg(built.savedRegisters[i], ctx);
  return true;
}

export function pluginCall(
  dest: number, table: AstTable, callee: number, ctx: CompilerContext, statement: boolean,
  evaluate: TableExpressionEvaluator, resolveNamespaceFunction: NamespaceFunctionResolver,
): boolean {
  // The Bun bootstrap can use TypeScript's parser, but that parser module is
  // intentionally absent from the generated selfhost dependency graph. Native
  // selfhost binaries always take the other parseSelfhostText branch, so erase
  // these bootstrap-only calls instead of treating them as missing plugins.
  if (ctx.deferPluginErrors && table.kinds[callee] === SyntaxKind.Identifier &&
      (astTextEquals(table, callee, "parseTypeScriptSource") ||
       astTextEquals(table, callee, "typeScriptAstTable"))) {
    movImm(dest, 0, ctx);
    return true;
  }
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
    ctx.sourcePluginCallDebug = `${fileName}:byte ${table.starts[callee]}: ${astText(table, node)}`;
  }
  if (!invokeSourceMember(table, callee, ctx, resolved, evaluate)) return false;
  if (typeof ctx.sourceCallResult === "number" && ctx.sourceCallResult !== dest)
    movReg(dest, ctx.sourceCallResult, ctx);
  return typeof ctx.sourceCallResult === "number" || statement;
}

// Lower a source AST call through the same registered plugin emitters as the
// TypeScript frontend. The call's callee and arguments stay as row indexes.
