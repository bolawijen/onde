import type * as ts from "typescript";
import { AST_FLAG_OPTIONAL_ACCESS } from "../parser/ast";
import type { AstTable } from "../parser/ast";
import { arrayLiteralElements } from "./eval-array";
import { sourceCallArguments, typeScriptCallArguments } from "./call-spread";
import { warnUnsupported } from "../diagnostic";
import { astNameId, astText, astTextEquals } from "./ast-text";
import { isStringValue } from "./eval-predicates";
import { SyntaxKind } from "../parser/syntax";
import { identifierText } from "../parser/identifier";
import type { CompilerContext } from "./context";
import { readIntern, readNameId, readNameLocation, readNumericConstant } from "../name";
import {
  addImm, cmp, cmpJccFalse, jccFalse, jmp, loadElem, loadElemIndexed,
  movImm, movReg, patchJump, popReg, pushReg, storeElem, storeElemImm, storeElemIndexed, subImm,
} from "./control-flow";
import { allocArray, allocArrayValue, bufferSize, bufferSigned, evalString, getBuffer, getBufferById, numericLiteral, stringAddr } from "./tables";
import { nameValueRegister } from "./eval-storage";
import { CMP_GT, CMP_LT } from "./ops";
import { exitProcess } from "./syscall";
import { loadNameLocation } from "./local-storage";
import { canLowerElementIndex, lowerElementIndex } from "./eval-element-access";

const RAX = 0;
const R10 = 10;
const R11 = 11;
type expr = (dest: number, expr: ts.Expression, ctx: CompilerContext) => boolean;

function arrayBaseRegister(name: string, base: number, ctx: CompilerContext): number {
  const location = readNameLocation(readIntern(name, ctx), ctx);
  if (location?.kind === "local" || location?.kind === "global" && location.register === undefined) {
    loadNameLocation(8, location, ctx.functionFrame ?? undefined, ctx);
    return 8;
  }
  return base;
}

function storeArrayElement(
  name: string, base: number, index: number, element: ts.Expression, ctx: CompilerContext, expr: expr,
): boolean {
  if (numericLiteral(element) !== undefined) {
    storeElemImm(arrayBaseRegister(name, base, ctx), index * 8, numericLiteral(element) as number, 8, ctx);
    return true;
  }
  if (evalString(element, ctx) !== null) {
    stringAddr(RAX, evalString(element, ctx) as string, ctx);
    storeElem(arrayBaseRegister(name, base, ctx), index * 8, RAX, 8, ctx);
    return true;
  }
  if (!expr(RAX, element, ctx)) return false;
  storeElem(arrayBaseRegister(name, base, ctx), index * 8, RAX, 8, ctx);
  return true;
}

type ArrayValueEvaluator = (
  dest: number, expression: ts.Expression | AstTable, ctx: CompilerContext, index?: number,
) => boolean;

type ArrayValueElement = { expression: ts.Expression | AstTable; index: number };

function flattenTypeScriptArray(
  expression: ts.ArrayLiteralExpression, depth = 0,
): ts.Expression[] | undefined {
  if (depth > 64) return undefined;
  const result: ts.Expression[] = [];
  for (const element of expression.elements) {
    if (element.kind !== SyntaxKind.SpreadElement) {
      result.push(element);
      continue;
    }
    const spread = (element as ts.SpreadElement).expression;
    if (spread.kind !== SyntaxKind.ArrayLiteralExpression) return undefined;
    const nested = flattenTypeScriptArray(spread as ts.ArrayLiteralExpression, depth + 1);
    if (nested === undefined) return undefined;
    for (const nestedElement of nested) result.push(nestedElement);
  }
  return result;
}

/** Materialize an array literal wherever an expression value is required. */
export function arrayLiteralExpression(
  dest: number,
  expression: ts.Expression | AstTable,
  ctx: CompilerContext,
  index: number,
  evaluate: ArrayValueEvaluator,
): boolean {
  let elements: ArrayValueElement[];
  if (index >= 0) {
    const table = expression as AstTable;
    const expanded = arrayLiteralElements(table, index);
    if (expanded === undefined) return false;
    elements = expanded.map(element => ({ expression: table, index: element }));
  } else {
    const source = expression as ts.ArrayLiteralExpression;
    if (source.kind !== SyntaxKind.ArrayLiteralExpression) return false;
    const expanded = flattenTypeScriptArray(source);
    if (expanded === undefined) return false;
    elements = expanded.map(element => ({ expression: element, index: -1 }));
  }

  // The current array ABI stores 64-bit values and uses a 16-byte header.
  // Keep sizes bounded before emitting allocation or element stores.
  if (elements.length > 0x0ffff000) return false;
  const base = dest === 8 ? 9 : 8;
  allocArrayValue(base, elements.length, ctx, true);

  for (let elementIndex = 0; elementIndex < elements.length; elementIndex++) {
    const item = elements[elementIndex];
    const kind = item.index >= 0
      ? (item.expression as AstTable).kinds[item.index]
      : (item.expression as ts.Expression).kind;
    // mmap returns zeroed memory, so omitted elements already represent
    // undefined in the current pointer/value ABI.
    if (kind === SyntaxKind.OmittedExpression) continue;

    pushReg(base, ctx);
    const lowered = item.index >= 0
      ? evaluate(RAX, item.expression, ctx, item.index)
      : evaluate(RAX, item.expression, ctx);
    popReg(base, ctx);
    if (!lowered) return false;
    storeElem(base, elementIndex * 8, RAX, 8, ctx);
  }

  if (dest !== base) movReg(dest, base, ctx);
  return true;
}

export function initializeArray(name: string, elements: readonly ts.Expression[], ctx: CompilerContext, expr: expr): boolean {
  for (let index = 0; index < elements.length; index++)
    if (elements[index].kind === SyntaxKind.OmittedExpression) return false;
  const base = allocArray(name, elements.length, ctx);
  if (base === undefined) return false;
  for (let i = 0; i < elements.length; i++)
    if (!storeArrayElement(name, base, i, elements[i], ctx, expr)) return false;
  return true;
}

function bufferBaseRegister(name: string, ctx: CompilerContext): number | undefined {
  const location = readNameLocation(readIntern(name, ctx), ctx);
  if (location?.kind === "global" && location.register !== undefined) return location.register;
  if (location) {
    loadNameLocation(8, location, ctx.functionFrame ?? undefined, ctx);
    return 8;
  }
  return readNameId(readIntern(name, ctx), ctx);
}

function bufferIndexRegister(indexExpr: any, ctx: CompilerContext): number | undefined {
  const id = readIntern(identifierText(indexExpr as ts.Identifier), ctx);
  const location = readNameLocation(id, ctx);
  if (location) {
    loadNameLocation(R10, location, ctx.functionFrame ?? undefined, ctx);
    return R10;
  }
  return readNameId(id, ctx);
}

export function bufferLoad(dest: number, name: any, indexExpr: any, buf: number, ctx: CompilerContext): boolean {
  const literalIndex = numericLiteral(indexExpr);
  const constantIndex = literalIndex === undefined && indexExpr?.kind === SyntaxKind.Identifier
    ? readNumericConstant(readIntern(identifierText(indexExpr as ts.Identifier), ctx), ctx)
    : undefined;
  const fixedIndex = literalIndex ?? constantIndex;
  if (fixedIndex !== undefined && !Number.isSafeInteger(fixedIndex)) return false;

  const baseId = readIntern(name, ctx);
  const baseLocation = readNameLocation(baseId, ctx);
  const baseRegister = baseLocation?.kind === "global" && baseLocation.register !== undefined
    ? baseLocation.register
    : baseLocation ? 8 : readNameId(baseId, ctx);
  if (baseRegister === undefined || dest === baseRegister) return false;

  const size = bufferSize(buf, ctx);
  const byteOffset = fixedIndex === undefined ? undefined : fixedIndex * size;
  if (byteOffset !== undefined && (!Number.isSafeInteger(byteOffset) || byteOffset < -0x80000000 || byteOffset > 0x7fffffff)) return false;
  if (byteOffset === undefined && !canLowerElementIndex(indexExpr, ctx)) return false;

  name = bufferBaseRegister(name, ctx);
  if (name === undefined) return false;
  const signed = bufferSigned(buf, ctx);
  if (byteOffset !== undefined) {
    loadElem(dest, name, byteOffset, size, signed, ctx);
    return true;
  }

  // Keep the base alive while evaluating a compound index. The index
  // evaluator uses scratch registers, so reserve the base and destination.
  const indexReg = R10 !== dest && R10 !== name ? R10 :
    R11 !== dest && R11 !== name ? R11 : 8 !== dest && 8 !== name ? 8 : undefined;
  if (indexReg === undefined) return false;
  pushReg(name, ctx);
  lowerElementIndex(indexReg, indexExpr, ctx, name);
  popReg(name, ctx);
  loadElemIndexed(dest, name, indexReg, size, signed, ctx);
  return true;
}

function bufferStoreValueRegister(valueExpr: any, ctx: CompilerContext, expr: expr): number | undefined {
  if (valueExpr.kind === SyntaxKind.Identifier) {
    const id = readIntern(identifierText(valueExpr as ts.Identifier), ctx);
    const location = readNameLocation(id, ctx);
    if (location) {
      loadNameLocation(RAX, location, ctx.functionFrame ?? undefined, ctx);
      return RAX;
    }
    const legacy = readNameId(id, ctx);
    if (legacy !== undefined) return legacy;
  }
  return expr(RAX, valueExpr, ctx) ? RAX : undefined;
}


function canLowerBufferIndex(indexExpr: ts.Expression | undefined, ctx: CompilerContext): boolean {
  // Keep buffer stores on the same validation path as indexed loads. In
  // particular, this prevents legacy fallback rules from accepting indexes
  // that the shared lowering implementation cannot safely evaluate.
  return canLowerElementIndex(indexExpr, ctx);
}

export function bufferStore(name: any, indexExpr: any, valueExpr: any, buf: number, ctx: CompilerContext, expr: expr): boolean {
  // Validate before resolving the base: loading a local array base may emit code.
  if (!canLowerBufferIndex(indexExpr, ctx)) return false;
  const fixedIndex = numericLiteral(indexExpr);
  if (fixedIndex !== undefined) {
    const byteOffset = fixedIndex * bufferSize(buf, ctx);
    if (!Number.isSafeInteger(fixedIndex) || !Number.isSafeInteger(byteOffset) ||
      byteOffset < -0x80000000 || byteOffset > 0x7fffffff) return false;
  }
  name = bufferBaseRegister(name, ctx);
  if (name === undefined) return false;
  buf = bufferSize(buf, ctx);
  if (numericLiteral(indexExpr) !== undefined) {
    const slot = numericLiteral(indexExpr) as number;
    const literalValue = numericLiteral(valueExpr);
    if (literalValue !== undefined) {
      storeElemImm(name, slot * buf, literalValue, buf, ctx);
      return true;
    }
    const valueReg = bufferStoreValueRegister(valueExpr, ctx, expr);
    if (valueReg === undefined) return false;
    storeElem(name, slot * buf, valueReg, buf, ctx);
    return true;
  }
  // Preserve JavaScript's index-before-value evaluation order and keep the
  // computed index live even if RHS lowering reuses its scratch registers.
  const indexReg = name === R10 ? R11 : R10;
  pushReg(name, ctx);
  lowerElementIndex(indexReg, indexExpr, ctx);
  pushReg(indexReg, ctx);
  const valueReg = bufferStoreValueRegister(valueExpr, ctx, expr);
  if (valueReg === undefined) {
    popReg(indexReg, ctx);
    popReg(name, ctx);
    return false;
  }
  if (valueReg !== RAX) movReg(RAX, valueReg, ctx);
  popReg(indexReg, ctx);
  popReg(name, ctx);
  storeElemIndexed(name, indexReg, RAX, buf, ctx);
  return true;
}


type SourceArrayEvaluator = (dest: number, table: AstTable, ctx: CompilerContext, index: number) => boolean;

function sequenceElementSize(name: string, ctx: CompilerContext): number | undefined {
  const id = readIntern(name, ctx);
  const buffer = getBuffer(name, ctx);
  if (id < 0 || buffer < 0) return undefined;
  const size = bufferSize(buffer, ctx);
  if (ctx.arrayVars[id] === 1 && size === 8) return 8;
  if (ctx.arrayVars[id] === 1 && size === 1) return 1;
  return undefined;
}

function arrayReceiverRegister(name: string, avoid: number, ctx: CompilerContext): number | undefined {
  if (sequenceElementSize(name, ctx) === undefined) return undefined;
  return nameValueRegister(readIntern(name, ctx), avoid === 8 ? 9 : 8, ctx);
}

function sequenceElementSizeById(id: number, ctx: CompilerContext): number | undefined {
  if (id < 0) return undefined;
  const buffer = getBufferById(id, ctx);
  if (buffer < 0) return undefined;
  const size = bufferSize(buffer, ctx);
  if (ctx.arrayVars[id] === 1 && size === 8) return 8;
  if (ctx.arrayVars[id] === 1 && size === 1) return 1;
  return undefined;
}

function arrayReceiverRegisterById(id: number, avoid: number, ctx: CompilerContext): number | undefined {
  if (sequenceElementSizeById(id, ctx) === undefined) return undefined;
  return nameValueRegister(id, avoid === 8 ? 9 : 8, ctx);
}


const CONTEXT_BYTE_SEQUENCE_FIELDS = ["instructs", "internPool", "argKinds", "argVals", "stringVals"];
const CONTEXT_WORD_SEQUENCE_FIELDS = [
  "internStarts", "internLengths", "dataOffsets", "builtins", "namedImports",
  "importOffsets", "callArgStarts", "callArgCounts", "argNumbers", "runtimeStringVars",
  "floatVars", "booleanVars", "bufferSizes", "arrayVars", "integerArrayVars", "bufferSigned", "bufferLengths",
  "objectPropStarts", "objectPropCounts", "objectPropNames", "objectPropValues",
  "objectLayouts", "objectPropRootNames", "objectPropRootLayouts", "objectPropValueTypes",
  "objectPropObjectIds", "objectInitIndices", "blobLengths", "blobOffsets", "blobTypes",
  "patchOffsets", "patchIndexes", "patchKinds", "identifiers", "identifierPaths", "imports",
  "vars", "globalNameIds", "globalOffsets", "constantIds", "constantValues", "funcNames",
  "funcParamStarts", "funcParamCounts", "funcParamNames", "funcLocalCounts", "funcStmts",
  "funcSources", "funcOwnerSources", "funcOffsets", "funcReturnLayouts",
  "funcReturnParamIndices", "funcParamLayoutIds", "callOperands", "callFuncs",
  "loopBreakJumps", "loopContinueJumps", "loopBreakStarts", "loopContinueStarts",
  "switchDispatchJumps", "switchClauseStarts", "switchDispatchStarts",
  "switchClauseStartStarts", "switchDefaultNodes", "switchDefaultIndexes",
  "switchCurrentClauses", "switchNodes", "localNames", "localNameScopes", "returnJumps",
  "localModuleSpecs", "localModuleImportTables", "localModuleImportSpecs", "localImportNames",
  "namespaceImportIds", "namespaceImportStarts", "namespaceImportCounts",
  "namespaceImportMemberIds", "namespaceImportFunctions", "namespaceConstantIds",
  "namespaceConstantStarts", "namespaceConstantCounts", "namespaceConstantMemberIds",
  "namespaceConstantValueIds", "modules", "ignoredImports", "moduleImports", "moduleSources",
  "warningMessages", "pluginErrors",
];

export function contextSequenceElementSize(table: AstTable, receiver: number, ctx: CompilerContext): number | undefined {
  if (table.kinds[receiver] !== SyntaxKind.PropertyAccessExpression ||
      (table.flags[receiver] & AST_FLAG_OPTIONAL_ACCESS) !== 0) return undefined;
  const context = table.firstChildren[receiver];
  const field = context === -1 ? -1 : table.nextSiblings[context];
  if (context === -1 || field === -1 || table.kinds[context] !== SyntaxKind.Identifier ||
      table.kinds[field] !== SyntaxKind.Identifier ||
      (!astTextEquals(table, context, "ctx") && !astTextEquals(table, context, "context")) ||
      ctx.activeFunction < 0) return undefined;

  const contextId = astNameId(table, context, ctx);
  const parameterStart = ctx.funcParamStarts[ctx.activeFunction] ?? 0;
  const parameterCount = ctx.funcParamCounts[ctx.activeFunction] ?? 0;
  let isContextParameter = false;
  for (let parameter = 0; parameter < parameterCount; parameter++) {
    if (ctx.funcParamNames[parameterStart + parameter] === contextId) {
      isContextParameter = true;
      break;
    }
  }
  if (!isContextParameter) return undefined;

  for (const name of CONTEXT_BYTE_SEQUENCE_FIELDS)
    if (astTextEquals(table, field, name)) return 1;
  for (const name of CONTEXT_WORD_SEQUENCE_FIELDS)
    if (astTextEquals(table, field, name)) return 8;
  return undefined;
}

function readSequenceLength(dest: number, base: number, ctx: CompilerContext): void {
  loadElem(dest, base, -16, 8, false, ctx);
}

function appendSequenceValue(dest: number, base: number, size: number, ctx: CompilerContext): boolean {
  readSequenceLength(R10, base, ctx);
  loadElem(R11, base, -8, 8, false, ctx);
  cmp({ reg: R10 }, { reg: R11 }, ctx);
  const full = jccFalse(cmpJccFalse(CMP_LT), ctx);
  movReg(R11, R10, ctx);
  storeElemIndexed(base, R11, RAX, size, ctx);
  addImm(R10, 1, ctx);
  storeElem(base, -16, R10, 8, ctx);
  if (dest !== R10) movReg(dest, R10, ctx);
  const done = jmp(ctx);
  patchJump(full, ctx.instructs.length, ctx);
  exitProcess(ctx, 1);
  patchJump(done, ctx.instructs.length, ctx);
  return true;
}

function removeSequenceValue(dest: number, base: number, size: number, ctx: CompilerContext): boolean {
  readSequenceLength(R10, base, ctx);
  cmp({ reg: R10 }, { imm: 0 }, ctx);
  const empty = jccFalse(cmpJccFalse(CMP_GT), ctx);
  subImm(R10, 1, ctx);
  storeElem(base, -16, R10, 8, ctx);
  loadElemIndexed(dest, base, R10, size, false, ctx);
  const done = jmp(ctx);
  patchJump(empty, ctx.instructs.length, ctx);
  movImm(dest, 0, ctx);
  patchJump(done, ctx.instructs.length, ctx);
  return true;
}

function addSequenceFront(dest: number, base: number, size: number, ctx: CompilerContext): boolean {
  movReg(2, RAX, ctx);
  readSequenceLength(R10, base, ctx);
  loadElem(R11, base, -8, 8, false, ctx);
  cmp({ reg: R10 }, { reg: R11 }, ctx);
  const full = jccFalse(cmpJccFalse(CMP_LT), ctx);
  const shift = ctx.instructs.length;
  cmp({ reg: R10 }, { imm: 0 }, ctx);
  const shifted = jccFalse(cmpJccFalse(CMP_GT), ctx);
  subImm(R10, 1, ctx);
  loadElemIndexed(RAX, base, R10, size, false, ctx);
  movReg(R11, R10, ctx);
  addImm(R11, 1, ctx);
  storeElemIndexed(base, R11, RAX, size, ctx);
  patchJump(jmp(ctx), shift, ctx);
  const insert = ctx.instructs.length;
  patchJump(shifted, insert, ctx);
  storeElem(base, 0, 2, size, ctx);
  addImm(R10, 1, ctx);
  storeElem(base, -16, R10, 8, ctx);
  if (dest !== R10) movReg(dest, R10, ctx);
  const done = jmp(ctx);
  const failed = ctx.instructs.length;
  patchJump(full, failed, ctx);
  exitProcess(ctx, 1);
  patchJump(done, ctx.instructs.length, ctx);
  return true;
}

export function arrayMethodCall(
  callExpr: ts.CallExpression, ctx: CompilerContext, evaluate: expr,
): number | undefined {
  const callee = callExpr.expression;
  if (callee.kind !== SyntaxKind.PropertyAccessExpression) return undefined;
  const access = callee as ts.PropertyAccessExpression;
  if (access.expression.kind !== SyntaxKind.Identifier) return undefined;
  const method = identifierText(access.name);
  if (method !== "push" && method !== "pop" && method !== "unshift") return undefined;

  const argumentsList = typeScriptCallArguments(callExpr);
  if (argumentsList === undefined) {
    warnUnsupported(callExpr, "array method spread arguments must come from array literals", ctx);
    return undefined;
  }
  const count = argumentsList.length;
  if (method === "pop" && count !== 0 || method === "unshift" && count > 1) return undefined;

  const name = identifierText(access.expression as ts.Identifier);
  const size = sequenceElementSize(name, ctx);
  if (size === undefined) return undefined;
  const base = arrayReceiverRegister(name, RAX, ctx);
  if (base === undefined) return undefined;
  if (method === "pop") {
    removeSequenceValue(RAX, base, size, ctx);
    return RAX;
  }
  if (count === 0) {
    readSequenceLength(RAX, base, ctx);
    return RAX;
  }

  for (let index = 0; index < argumentsList.length; index++) {
    pushReg(base, ctx);
    const lowered = evaluate(RAX, argumentsList[index], ctx);
    popReg(base, ctx);
    if (!lowered) return undefined;
    if (method === "unshift")
      return addSequenceFront(RAX, base, size, ctx) ? RAX : undefined;
    if (!appendSequenceValue(RAX, base, size, ctx)) return undefined;
  }
  return RAX;
}

export function sourceArrayMethodCall(
  dest: number, table: AstTable, index: number, ctx: CompilerContext,
  _statement: boolean, evaluate: SourceArrayEvaluator,
): boolean {
  const callee = table.firstChildren[index];
  if (callee < 0 || table.kinds[callee] !== SyntaxKind.PropertyAccessExpression) return false;
  const receiver = table.firstChildren[callee];
  const property = receiver < 0 ? -1 : table.nextSiblings[receiver];
  if (receiver < 0 || property < 0) return false;
  const isPush = astTextEquals(table, property, "push");
  const isPop = astTextEquals(table, property, "pop");
  const isUnshift = astTextEquals(table, property, "unshift");
  if (!isPush && !isPop && !isUnshift) return false;

  const directReceiver = table.kinds[receiver] === SyntaxKind.Identifier;
  const nameId = directReceiver ? astNameId(table, receiver, ctx) : -1;
  const size = directReceiver
    ? sequenceElementSizeById(nameId, ctx)
    : contextSequenceElementSize(table, receiver, ctx);
  if (size === undefined) return false;
  const argumentsList = sourceCallArguments(table, index);
  if (argumentsList === undefined) {
    ctx.warnings.add(`source array method at byte ${table.starts[index]} uses a spread argument that is not a static array literal`);
    return false;
  }
  if (isPop && argumentsList.length !== 0) return false;
  if (isUnshift && argumentsList.length > 1) return false;
  let base: number;
  if (directReceiver) {
    const register = arrayReceiverRegisterById(nameId, dest, ctx);
    if (register === undefined) return false;
    base = register;
  } else {
    base = dest === 8 ? 9 : 8;
    if (!evaluate(base, table, ctx, receiver)) return false;
  }
  if (isPop) return removeSequenceValue(dest, base, size, ctx);
  if (argumentsList.length === 0) {
    readSequenceLength(dest, base, ctx);
    return true;
  }
  if (isUnshift) {
    const argument = argumentsList[0];
    pushReg(base, ctx);
    const isStringElement = size === 8 && isStringValue(table, argument, ctx);
    const lowered = evaluate(RAX, table, ctx, argument);
    popReg(base, ctx);
    if (!lowered) return false;
    if (isStringElement && nameId >= 0) ctx.bufferSigned[nameId] = 1;
    return addSequenceFront(dest, base, size, ctx);
  }
  // Array.prototype.push appends every expanded argument in source order and
  // evaluates each element exactly once.
  for (const argument of argumentsList) {
    const isStringElement = size === 8 && isStringValue(table, argument, ctx);
    pushReg(base, ctx);
    const lowered = evaluate(RAX, table, ctx, argument);
    popReg(base, ctx);
    if (!lowered) return false;
    if (isStringElement) ctx.bufferSigned[nameId] = 1;
    if (!appendSequenceValue(dest, base, size, ctx)) return false;
  }
  return true;
}
