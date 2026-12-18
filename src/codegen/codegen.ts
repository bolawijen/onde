import { Bytes } from "../bytes";
import { SyntaxKind, syntaxKindName } from "../parser/syntax";
import { identifierText } from "../parser/identifier";
import { PARAM_LAYOUT_LINKED_IMPORT_ARRAY, PARAM_LAYOUT_LINKED_SOURCE_ARRAY } from "./context";
import type { CompilerContext } from "./context";
import { readIntern, readNameId, writeIntern, writeNameLocation, pushLocalNameScope, popLocalNameScope } from "../name";
import { isModule } from "../plugin";
import { addImm, cmp, cmpByteIndexedImm, cmpJccFalse, jccFalse, jmp, load, loadElem, loadElemIndexed, patchJump, movImm, movReg, store, subImm } from "./control-flow";
import { movPatch, patchImm32 } from "./patch";
import { exitProcess, SYS_WRITE } from "./syscall";
import { collectFunctions, functionBlobs, inFunction, recordReturn, recordExceptionReturn, functionReturnArrayInfo } from "./functions";
import { evalSourceString, resetTables, getBufferById, bufferSize, bufferSigned } from "./tables";
import {
  R_RAX, declareVariables, assignment, expr, step,
  evalCall,
} from "./eval";
import { compareCondition, resolveCondition } from "./conditions";
import { bindIteration } from "./iteration";
import type { IterationValue } from "./iteration";
import { switchStatementTable } from "./switch";
import { addWarning, warnUnsupported } from "../diagnostic";
import { AST_FLAG_CONST, astLiteralText, astLiteralIsValid, identifierTextForId, numericLiteralValue } from "../parser/ast";
import type { AstTable } from "../parser/ast";
import { astNameId, astTextEquals, internAstNames } from "./ast-text";
import { visitExpressionStatement } from "./expression";
import { materializeObjectLiteral } from "./object-literal";
import { arrayLiteralElements } from "./eval-array";
import { contextSequenceElementSize } from "./context-sequences";
import { isRuntimeStringExpression } from "./eval-runtime-strings";
import { tableTypeof } from "./call-types";
import { CMP_LT, CMP_NE } from "./ops";
import { loadNameLocation, storeNameLocation } from "./local-storage";
import { isIntegerExpression, setIntegerVariable } from "./eval-integers";

type CodegenCheckpoint = Record<string, unknown> & {
  pluginErrors: string[];
};

function thrownValuesAreIntegers(table: AstTable, body: number, ctx: CompilerContext): boolean {
  if (body < 0) return false;
  const pending = [body];
  let found = false;
  while (pending.length > 0) {
    const node = pending.pop()!;
    const kind = table.kinds[node];
    if (node !== body &&
        (kind === SyntaxKind.FunctionDeclaration || kind === SyntaxKind.ArrowFunction)) continue;
    if (kind === SyntaxKind.ThrowStatement) {
      const value = table.firstChildren[node];
      if (value < 0 || !isIntegerExpression(table, value, ctx)) return false;
      found = true;
    }
    for (let child = table.firstChildren[node]; child !== -1; child = table.nextSiblings[child])
      pending.push(child);
  }
  return found;
}

function cloneCheckpointValue(
  value: unknown, seenObjects: object[], seenCopies: unknown[],
): unknown {
  if (value === null || typeof value !== "object") return value;
  const object = value as object;
  const previous = seenObjects.indexOf(object);
  if (previous !== -1) return seenCopies[previous];

  // CompilerContext uses these exact built-in prototypes for its mutable
  // storage lanes. Prototype identity avoids requiring instanceof lowering.
  const prototype = Object.getPrototypeOf(value);
  if (prototype === Uint8Array.prototype) return (value as Uint8Array).slice();
  if (prototype === Bytes.prototype) {
    const bytes = value as Bytes;
    const copy = Object.create(Bytes.prototype) as Bytes;
    copy.buffer = bytes.buffer.slice();
    copy.length = bytes.length;
    seenObjects[seenObjects.length] = object;
    seenCopies[seenCopies.length] = copy;
    return copy;
  }
  if (prototype === Array.prototype) {
    const array = value as unknown[];
    const copy: unknown[] = [];
    seenObjects[seenObjects.length] = object;
    seenCopies[seenCopies.length] = copy;
    for (let index = 0; index < array.length; index++)
      copy[index] = cloneCheckpointValue(array[index], seenObjects, seenCopies);
    return copy;
  }
  if (prototype !== Object.prototype && prototype !== null) return value;
  const copy = Object.create(prototype) as Record<string, unknown>;
  seenObjects[seenObjects.length] = object;
  seenCopies[seenCopies.length] = copy;
  const entries = Object.entries(value as Record<string, unknown>);
  for (let index = 0; index < entries.length; index++) {
    const key = entries[index][0];
    const item = entries[index][1];
    copy[key] = cloneCheckpointValue(item, seenObjects, seenCopies);
  }
  return copy;
}

function checkpointCodegen(ctx: CompilerContext): CodegenCheckpoint {
  const checkpoint: CodegenCheckpoint = { pluginErrors: ctx.pluginErrors };
  const seenObjects: object[] = [];
  const seenCopies: unknown[] = [];
  const entries = Object.entries(ctx);
  // Warning sets stay live so diagnostics discovered inside speculative code
  // remain visible after rollback. Other mutable arrays and plain records get
  // independent snapshots; Map/Set instances stay shared and are read-only
  // during a statement checkpoint.
  for (let index = 0; index < entries.length; index++) {
    const key = entries[index][0];
    const value = entries[index][1];
    if (key === "warnings" || key === "warningKeys" || key === "warningMessages" || key === "pluginErrors") continue;
    checkpoint[key] = cloneCheckpointValue(value, seenObjects, seenCopies);
  }
  return checkpoint;
}

function rollbackCodegen(ctx: CompilerContext, checkpoint: CodegenCheckpoint): void {
  // Keep the append-only diagnostics and plugin-error lanes live. The warning
  // sets are intentionally not replaced by the checkpoint snapshot.
  const warnings = ctx.warnings;
  const warningKeys = ctx.warningKeys;
  const warningMessages = ctx.warningMessages;
  const pluginErrors = ctx.pluginErrors;
  const exceptionJumps = ctx.exceptionJumps;
  const savedExceptionJumps = checkpoint.exceptionJumps as number[][];
  const entries = Object.entries(checkpoint);
  for (let index = 0; index < entries.length; index++) {
    const key = entries[index][0];
    const value = entries[index][1];
    if (key === "pluginErrors" || key === "warningMessages") continue;
    ctx[key] = value;
  }
  exceptionJumps.length = savedExceptionJumps.length;
  for (let index = 0; index < savedExceptionJumps.length; index++) {
    const live = exceptionJumps[index] ?? (exceptionJumps[index] = []);
    live.length = 0;
    const saved = savedExceptionJumps[index];
    for (let operandIndex = 0; operandIndex < saved.length; operandIndex++)
      live[live.length] = saved[operandIndex];
  }
  ctx.exceptionJumps = exceptionJumps;
  ctx.warnings = warnings;
  ctx.warningKeys = warningKeys;
  ctx.warningMessages = warningMessages;
  ctx.pluginErrors = pluginErrors;
}

function sourceImport(index: number, table: AstTable): { spec: string; bindings: { imported: string; local: string }[]; namespace?: string } {
  let spec = "";
  let namespace: string | undefined;
  const bindings: { imported: string; local: string }[] = [];
  for (let child = table.firstChildren[index]; child !== -1; child = table.nextSiblings[child]) {
    if (table.kinds[child] === SyntaxKind.StringLiteral) {
      spec = astLiteralText(table, child);
    } else if (table.kinds[child] === SyntaxKind.DefaultClause) {
      const local = table.firstChildren[child];
      if (local !== -1) bindings.push({
        imported: "default",
        local: identifierTextForId(table.nameIds[local]) ?? "",
      });
    } else if (table.kinds[child] === SyntaxKind.NamespaceImport) {
      const local = table.firstChildren[child];
      if (local !== -1) namespace = identifierTextForId(table.nameIds[local]) ?? "";
    } else if (table.kinds[child] === SyntaxKind.ImportSpecifier) {
      const importedNode = table.firstChildren[child];
      if (importedNode === -1) continue;
      const localNode = table.nextSiblings[importedNode];
      const imported = identifierTextForId(table.nameIds[importedNode]) ?? "";
      const local = localNode === -1 ? imported : identifierTextForId(table.nameIds[localNode]) ?? "";
      bindings.push({ imported, local });
    }
  }
  return { spec, bindings, namespace };
}

function isLocalModuleImport(table: AstTable, spec: string, ctx: CompilerContext): boolean {
  // Prefer the exact AST object. Parsers may create equivalent source-table
  // wrappers for the same source buffer, so fall back to source identity only
  // when that buffer identifies one unambiguous owning module.
  for (let i = 0; i < ctx.localModuleImportTables.length; i++) {
    if (ctx.localModuleImportTables[i] === table && ctx.localModuleImportSpecs[i] === spec)
      return true;
  }

  let owner: AstTable | undefined;
  for (let i = 0; i < ctx.localModuleImportTables.length; i++) {
    const candidate = ctx.localModuleImportTables[i];
    if (ctx.localModuleImportSpecs[i] !== spec || table.source === undefined ||
        candidate.source !== table.source) continue;
    if (owner !== undefined && owner !== candidate) return false;
    owner = candidate;
  }
  return owner !== undefined;
}

function throwValueNode(table: AstTable, index: number): number | undefined {
  let value = table.firstChildren[index];
  if (value === -1) return undefined;
  if (table.kinds[value] === SyntaxKind.NewExpression) {
    // Accept both the native parser's CallExpression wrapper and the
    // TypeScript adapter's direct constructor/argument child layout.
    let callee = table.firstChildren[value];
    if (callee === -1) return undefined;
    if (table.kinds[callee] === SyntaxKind.CallExpression)
      callee = table.firstChildren[callee];
    if (callee === -1 || table.kinds[callee] !== SyntaxKind.Identifier) return undefined;
    if (!astTextEquals(table, callee, "Error") && !astTextEquals(table, callee, "TypeError") &&
        !astTextEquals(table, callee, "RangeError")) return undefined;
    value = table.nextSiblings[callee];
    if (value === -1 || table.nextSiblings[value] !== -1) return undefined;
  }
  return value;
}

function throwMessage(table: AstTable, index: number, ctx: CompilerContext): string | undefined {
  const value = throwValueNode(table, index);
  if (value === undefined) return undefined;
  if (table.kinds[value] === SyntaxKind.StringLiteral) {
    return astLiteralIsValid(table, value) ? astLiteralText(table, value) : undefined;
  }
  // Resolve strings folded into const locals, concatenations, and templates.
  return evalSourceString(table, value, ctx);
}

function isRuntimeStringThrow(table: AstTable, index: number, ctx: CompilerContext): boolean {
  const value = throwValueNode(table, index);
  if (value === undefined || table.kinds[value] === SyntaxKind.StringLiteral ||
      table.kinds[value] === SyntaxKind.NoSubstitutionTemplateLiteral) return false;
  return tableTypeof(table, value, ctx) === "string" || isRuntimeStringExpression(table, value);
}
function emitThrowMessage(message: string, ctx: CompilerContext): void {
  const length = ctx.internPool.writeUtf8(message + "\n");
  const offset = ctx.internPool.length - length;
  ctx.instructs.push(0xb8, SYS_WRITE, 0, 0, 0, 0xbf, 2, 0, 0, 0, 0xbe);
  patchImm32(ctx, offset);
  ctx.instructs.push(0xba, length & 0xff, (length >>> 8) & 0xff, (length >>> 16) & 0xff, (length >>> 24) & 0xff, 0x0f, 0x05);
  exitProcess(ctx, 1);
}

// Print a runtime UTF-8 C string carried in RAX. The scan stops at its
// terminating NUL; a null pointer falls back to a stable generic diagnostic.
function emitRuntimeStringThrow(ctx: CompilerContext): void {
  cmp({ reg: R_RAX }, { imm: 0 }, ctx);
  const missing = jccFalse(cmpJccFalse(CMP_NE), ctx);
  movReg(6, R_RAX, ctx); // rsi = string pointer
  movImm(10, 0, ctx); // r10 = byte length
  const scan = ctx.instructs.length;
  cmpByteIndexedImm(6, 10, 0, ctx);
  const done = jccFalse(cmpJccFalse(CMP_NE), ctx);
  addImm(10, 1, ctx);
  patchJump(jmp(ctx), scan, ctx);
  patchJump(done, ctx.instructs.length, ctx);

  ctx.instructs.push(0xb8, SYS_WRITE, 0, 0, 0, 0xbf, 2, 0, 0, 0);
  movReg(2, 10, ctx); // rdx = scanned byte length
  ctx.instructs.push(0x0f, 0x05);
  emitThrowMessage("", ctx);

  patchJump(missing, ctx.instructs.length, ctx);
  emitThrowMessage("uncaught exception", ctx);
}

function containsAbruptStatement(
  table: AstTable, root: number, includeThrow: boolean,
  includeReturn = false, includeLoopExit = false,
): boolean {
  const pending = [{ node: root, breakDepth: 0, continueDepth: 0 }];
  while (pending.length > 0) {
    const frame = pending.pop()!;
    const kind = table.kinds[frame.node];
    if (kind === SyntaxKind.FunctionDeclaration || kind === SyntaxKind.FunctionExpression ||
        kind === SyntaxKind.ArrowFunction) continue;
    if (includeReturn && kind === SyntaxKind.ReturnStatement ||
        includeLoopExit && kind === SyntaxKind.BreakStatement && frame.breakDepth === 0 ||
        includeLoopExit && kind === SyntaxKind.ContinueStatement && frame.continueDepth === 0 ||
        includeThrow && kind === SyntaxKind.ThrowStatement) return true;

    const isLoop = kind === SyntaxKind.ForStatement || kind === SyntaxKind.ForOfStatement ||
      kind === SyntaxKind.ForInStatement || kind === SyntaxKind.WhileStatement;
    const breakDepth = frame.breakDepth + (isLoop || kind === SyntaxKind.SwitchStatement ? 1 : 0);
    const continueDepth = frame.continueDepth + (isLoop ? 1 : 0);
    for (let child = table.firstChildren[frame.node]; child !== -1; child = table.nextSiblings[child])
      pending.push({ node: child, breakDepth, continueDepth });
  }
  return false;
}

type FinallyExit = "return" | "break" | "continue" | "throw";

function runPendingFinalizers(
  exit: FinallyExit, ctx: CompilerContext, exceptionFinallyDepth: number,
): boolean {
  const stack = ctx.finallyStack;
  const frames = stack.slice();
  const pending: { frame: typeof frames[number]; index: number }[] = [];
  for (let index = frames.length - 1; index >= 0; index--) {
    const frame = frames[index];
    if (exit === "return" ||
        exit === "break" && ctx.loopBreakStarts.length <= frame.breakDepth ||
        exit === "continue" && ctx.loopContinueStarts.length <= frame.continueDepth ||
        exit === "throw" && index >= exceptionFinallyDepth)
      pending.push({ frame, index });
  }
  if (pending.length === 0) return true;

  const warningsBefore = ctx.warnings.size;
  // rbx is preserved by the function prologue and is not allocated to
  // function locals. Keep return/throw values across finally expressions.
  if (exit === "return" || exit === "throw") movReg(3, R_RAX, ctx);
  for (let pendingIndex = 0; pendingIndex < pending.length; pendingIndex++) {
    const entry = pending[pendingIndex];
    const { frame, index } = entry;
    // The currently emitted finally is no longer active. Abrupt completion
    // from it must unwind only outer finally frames and must not be caught by
    // the catch clause belonging to this same try statement.
    ctx.finallyStack = frames.slice(0, index);
    const savedExceptionJumps = ctx.exceptionJumps;
    const savedExceptionDepths = ctx.exceptionFinallyDepths;
    const outerHandlers: number[][] = [];
    const outerDepths: number[] = [];
    for (let handler = 0; handler < savedExceptionJumps.length; handler++) {
      const depth = savedExceptionDepths[handler] ?? 0;
      if (depth <= index) {
        outerHandlers.push(savedExceptionJumps[handler]);
        outerDepths.push(depth);
      }
    }
    ctx.exceptionJumps = outerHandlers;
    ctx.exceptionFinallyDepths = outerDepths;

    // A finally block is a sibling of the protected try/catch blocks. Hide
    // lexical scopes created inside those blocks while emitting its inline
    // copy, then restore them for the remainder of the protected body.
    const hiddenScopes = ctx.localNameScopes.slice(frame.localScopeDepth);
    const previousScopeCache = ctx.finallyScopeCache;
    ctx.localNameScopes = ctx.localNameScopes.slice(0, frame.localScopeDepth);
    ctx.finallyScopeCache = frame.scopeCache;
    visit(frame.node, frame.table, ctx);
    ctx.finallyScopeCache = previousScopeCache;
    ctx.localNameScopes = ctx.localNameScopes.concat(hiddenScopes);

    ctx.exceptionJumps = savedExceptionJumps;
    ctx.exceptionFinallyDepths = savedExceptionDepths;
    stack.length = 0;
    for (let frameIndex = 0; frameIndex < frames.length; frameIndex++)
      stack[stack.length] = frames[frameIndex];
    ctx.finallyStack = stack;
  }
  if (exit === "return" || exit === "throw") movReg(R_RAX, 3, ctx);
  return ctx.warnings.size === warningsBefore;
}

// A source-function call reports an exception in EDX and keeps the thrown
// payload in RAX. Restore the caller's stable stack baseline before running
// finalizers or entering a catch block: argument evaluation may have temporary
// pushes or outgoing stack arguments outstanding at the call site.
function saveEntryStackBase(ctx: CompilerContext): void {
  if (ctx.entryStackBaseOffset < 0) {
    ctx.entryStackBaseOffset = ctx.internPool.length;
    ctx.internPool.push(new Uint8Array(8));
  }
  movPatch(8, ctx.entryStackBaseOffset, ctx);
  store(8, 0, 4, ctx);
  ctx.entryStackBaseReady = true;
}

export function handleCallException(ctx: CompilerContext): void {
  const handlerIndex = ctx.exceptionJumps.length - 1;
  const handler = handlerIndex < 0 ? undefined : ctx.exceptionJumps[handlerIndex];
  if (inFunction(ctx)) {
    movReg(4, 5, ctx);
    if (ctx.functionFrame) subImm(4, ctx.functionFrame.frameSize, ctx);
  } else if (ctx.entryStackBaseReady &&
      (handler !== undefined || ctx.finallyStack.length > 0)) {
    movPatch(8, ctx.entryStackBaseOffset, ctx);
    load(4, 8, 0, ctx);
  }
  if (handler !== undefined) {
    const depth = ctx.exceptionFinallyDepths[handlerIndex] ?? ctx.finallyStack.length;
    if (!runPendingFinalizers("throw", ctx, depth)) {
      emitThrowMessage("uncaught exception", ctx);
      return;
    }
    // The exception is now owned by this function's catch block. Clear the
    // callee status so calls made from the catch block start from a clean state.
    movImm(2, 0, ctx);
    ctx.exceptionJumps[handlerIndex].push(jmp(ctx));
    return;
  }

  if (!runPendingFinalizers("throw", ctx, 0)) {
    emitThrowMessage("uncaught exception", ctx);
    return;
  }
  if (inFunction(ctx)) {
    movImm(2, 1, ctx);
    recordExceptionReturn(jmp(ctx), ctx);
  } else {
    emitThrowMessage("uncaught exception", ctx);
  }
}

function forOfName(table: AstTable, nameNode: number): string {
  return identifierTextForId(table.nameIds[nameNode]) ?? "";
}
function forOfArrayValues(table: AstTable, iterable: number, ctx: CompilerContext): IterationValue[] | undefined {
  const elements = arrayLiteralElements(table, iterable);
  if (elements === undefined) return undefined;
  const values: IterationValue[] = [];
  for (let elementIndex = 0; elementIndex < elements.length; elementIndex++) {
    const element = elements[elementIndex];
    if (table.kinds[element] === SyntaxKind.StringLiteral || table.kinds[element] === SyntaxKind.NoSubstitutionTemplateLiteral) {
      values.push({ str: astLiteralText(table, element) });
    } else if (table.kinds[element] === SyntaxKind.NumericLiteral) {
      const value = numericLiteralValue(table, element);
      if (!Number.isFinite(value)) return undefined;
      values.push({ imm: value });
    } else if (table.kinds[element] === SyntaxKind.TrueKeyword || table.kinds[element] === SyntaxKind.FalseKeyword) {
      values.push({ imm: table.kinds[element] === SyntaxKind.TrueKeyword ? 1 : 0 });
    } else if (table.kinds[element] === SyntaxKind.Identifier) {
      const id = astNameId(table, element, ctx);
      const reg = readNameId(id, ctx);
      if (reg === undefined) return undefined;
      values.push({ reg });
    } else return undefined;
  }
  return values;
}

function forOfStringValues(table: AstTable, iterable: number): IterationValue[] {
  return Array.from(astLiteralText(table, iterable), (value) => ({ str: value }));
}
function forOfConstArrayInitializer(table: AstTable, iterable: number, ctx: CompilerContext): number {
  if (table.kinds[iterable] !== SyntaxKind.Identifier ||
      (!astTextEquals(table, iterable, "CONTEXT_BYTE_SEQUENCE_FIELDS") &&
       !astTextEquals(table, iterable, "CONTEXT_WORD_SEQUENCE_FIELDS"))) return -1;
  const nameId = astNameId(table, iterable, ctx);
  if (nameId < 0) return -1;
  for (let statement = table.firstChildren[0]; statement !== -1; statement = table.nextSiblings[statement]) {
    if (table.kinds[statement] !== SyntaxKind.VariableStatement ||
        (table.flags[statement] & AST_FLAG_CONST) === 0) continue;
    for (let group = table.firstChildren[statement]; group !== -1; group = table.nextSiblings[group]) {
      let declaration = group;
      const list = table.kinds[group] === SyntaxKind.VariableDeclarationList;
      if (list) declaration = table.firstChildren[group];
      else if (table.kinds[group] !== SyntaxKind.VariableDeclaration) continue;
      for (; declaration !== -1; declaration = table.nextSiblings[declaration]) {
        if (table.kinds[declaration] !== SyntaxKind.VariableDeclaration) continue;
        const name = table.firstChildren[declaration];
        const value = name === -1 ? -1 : table.nextSiblings[name];
        if (name !== -1 && astNameId(table, name, ctx) === nameId &&
            value !== -1 && table.kinds[value] === SyntaxKind.ArrayLiteralExpression) return value;
        if (!list) break;
      }
    }
  }
  return -1;
}

function forOfArrayResult(
  table: AstTable, nameNode: number, iterable: number, ctx: CompilerContext,
): { name: string; values: IterationValue[]; body: number } | undefined {
  const values = forOfArrayValues(table, iterable, ctx);
  return values === undefined ? undefined : {
    name: forOfName(table, nameNode), body: table.nextSiblings[iterable], values,
  };
}

function forOfValues(table: AstTable, index: number, ctx: CompilerContext): { name: string; values: IterationValue[]; body: number } | undefined {
  const declaration = table.firstChildren[index];
  if (declaration === -1 || table.kinds[declaration] !== SyntaxKind.VariableStatement) return undefined;
  const nameNode = table.firstChildren[table.firstChildren[declaration]];
  const iterable = table.nextSiblings[declaration];
  if (nameNode === -1 || table.kinds[nameNode] !== SyntaxKind.Identifier || iterable === -1 ||
      table.nextSiblings[iterable] === -1) return undefined;

  if (table.kinds[iterable] === SyntaxKind.StringLiteral || table.kinds[iterable] === SyntaxKind.NoSubstitutionTemplateLiteral)
    return { name: forOfName(table, nameNode), body: table.nextSiblings[iterable], values: forOfStringValues(table, iterable) };
  if (table.kinds[iterable] === SyntaxKind.ArrayLiteralExpression)
    return forOfArrayResult(table, nameNode, iterable, ctx);
  const constantArray = forOfConstArrayInitializer(table, iterable, ctx);
  if (constantArray !== -1) {
    const values = forOfArrayValues(table, constantArray, ctx);
    if (values === undefined) return undefined;
    return { name: forOfName(table, nameNode), body: table.nextSiblings[iterable], values };
  }
  return undefined;
}

type ForOfRuntimeLayout = {
  size: number;
  signed: boolean;
  stringElements: boolean;
  integerElements: boolean;
  bytesRecord: boolean;
};

function forOfRuntimeLayout(table: AstTable, iterable: number, ctx: CompilerContext): ForOfRuntimeLayout | undefined {
  const contextSize = contextSequenceElementSize(table, iterable, ctx);
  if (contextSize !== undefined) {
    let stringElements = false;
    if (table.kinds[iterable] === SyntaxKind.PropertyAccessExpression) {
      const receiver = table.firstChildren[iterable];
      const field = receiver === -1 ? -1 : table.nextSiblings[receiver];
      if (field !== -1) {
        stringElements = astTextEquals(table, field, "localModuleSpecs") ||
          astTextEquals(table, field, "localModuleImportSpecs") ||
          astTextEquals(table, field, "moduleSourceNames") ||
          astTextEquals(table, field, "warningMessages") ||
          astTextEquals(table, field, "pluginErrors") ||
          astTextEquals(table, field, "ignoredImports");
      }
    }
    return {
      size: contextSize, signed: false, stringElements,
      integerElements: contextSize < 8, bytesRecord: contextSize === 1,
    };
  }
  const kind = table.kinds[iterable];
  if (kind === SyntaxKind.Identifier) {
    const id = astNameId(table, iterable, ctx);
    const functionIndex = ctx.activeFunction;
    if (functionIndex >= 0) {
      const parameterStart = ctx.funcParamStarts[functionIndex] ?? 0;
      const parameterCount = ctx.funcParamCounts[functionIndex] ?? 0;
      for (let parameter = 0; parameter < parameterCount; parameter++) {
        const layoutIndex = parameterStart + parameter;
        if (ctx.funcParamNames[layoutIndex] !== id) continue;
        const layout = ctx.funcParamLayoutStates[layoutIndex];
        if (layout === PARAM_LAYOUT_LINKED_SOURCE_ARRAY ||
            layout === PARAM_LAYOUT_LINKED_IMPORT_ARRAY) {
          return {
            size: 8,
            signed: false,
            stringElements: false,
            integerElements: false,
            bytesRecord: false,
          };
        }
      }
    }
    const buffer = getBufferById(id, ctx);
    if (buffer !== -1) return {
      size: bufferSize(buffer, ctx), signed: bufferSigned(buffer, ctx),
      stringElements: ctx.arrayVars[id] === 1 && bufferSigned(buffer, ctx),
      integerElements: ctx.integerArrayVars[id] === 1 || bufferSize(buffer, ctx) < 8,
      bytesRecord: false,
    };
  }
  if (kind === SyntaxKind.CallExpression) {
    const result = functionReturnArrayInfo(table, iterable, ctx);
    if (result !== undefined) return {
      size: result.size, signed: result.stringElements,
      stringElements: result.stringElements, integerElements: result.integerElements,
      bytesRecord: false,
    };
  }
  if (kind === SyntaxKind.BinaryExpression &&
      table.operatorKinds[iterable] === SyntaxKind.QuestionQuestionToken) {
    const left = table.firstChildren[iterable];
    const right = left === -1 ? -1 : table.nextSiblings[left];
    if (left !== -1) {
      const leftLayout = forOfRuntimeLayout(table, left, ctx);
      if (leftLayout !== undefined) return leftLayout;
    }
    if (right !== -1) return forOfRuntimeLayout(table, right, ctx);
  }
  return undefined;
}

function forOfRuntimeArray(table: AstTable, index: number, ctx: CompilerContext): boolean {
  const initializer = table.firstChildren[index];
  if (initializer === -1 || table.kinds[initializer] !== SyntaxKind.VariableStatement) return false;
  const group = table.firstChildren[initializer];
  const declaration = group === -1 ? -1 :
    table.kinds[group] === SyntaxKind.VariableDeclarationList ? table.firstChildren[group] : group;
  const nameNode = declaration === -1 ? -1 : table.firstChildren[declaration];
  const iterable = table.nextSiblings[initializer];
  const body = iterable === -1 ? -1 : table.nextSiblings[iterable];
  if (nameNode === -1 || table.kinds[nameNode] !== SyntaxKind.Identifier ||
      iterable === -1 || body === -1) return false;
  const layout = forOfRuntimeLayout(table, iterable, ctx);
  if (layout === undefined || layout.size <= 0 || layout.size > 8) return false;

  const hiddenBaseId = ctx.localNames
    ? 0x70000000 - index * 2
    : 0x70000000 - ctx.globalNameIds.length;
  const baseLocation = writeNameLocation(hiddenBaseId, ctx);
  const indexLocation = writeNameLocation(hiddenBaseId - 1, ctx);
  const valueLocation = writeNameLocation(astNameId(table, nameNode, ctx), ctx);
  if (baseLocation === undefined || indexLocation === undefined || valueLocation === undefined) return false;
  const frame = ctx.functionFrame ?? undefined;

  if (!expr(8, table, ctx, iterable)) return false;
  storeNameLocation(baseLocation, 8, frame, ctx);
  movImm(10, 0, ctx);
  storeNameLocation(indexLocation, 10, frame, ctx);

  const head = ctx.instructs.length;
  loadNameLocation(8, baseLocation, frame, ctx);
  if (layout.bytesRecord) {
    loadElem(9, 8, 0, 8, false, ctx);
    loadElem(10, 8, 8, 8, false, ctx);
  } else {
    loadElem(10, 8, -16, 8, false, ctx);
    movReg(9, 8, ctx);
  }
  loadNameLocation(11, indexLocation, frame, ctx);
  cmp({ reg: 11 }, { reg: 10 }, ctx);
  const done = jccFalse(cmpJccFalse(CMP_LT), ctx);
  if (layout.bytesRecord) loadElemIndexed(R_RAX, 9, 11, 1, false, ctx);
  else loadElemIndexed(R_RAX, 9, 11, layout.size, layout.signed, ctx);
  storeNameLocation(valueLocation, R_RAX, frame, ctx);
  const valueId = astNameId(table, nameNode, ctx);
  ctx.runtimeStringVars[valueId] = layout.stringElements ? 1 : 0;
  ctx.integerVars[valueId] = layout.integerElements ? 1 : 0;
  ctx.floatVars[valueId] = 0;
  ctx.booleanVars[valueId] = 0;

  beginLoop(ctx);
  visit(body, table, ctx);
  patchContinues(ctx.loopContinueStarts[ctx.loopContinueStarts.length - 1], ctx.instructs.length, ctx);
  loadNameLocation(10, indexLocation, frame, ctx);
  addImm(10, 1, ctx);
  storeNameLocation(indexLocation, 10, frame, ctx);
  const back = jmp(ctx);
  patchJump(back, head, ctx);
  patchJump(done, ctx.instructs.length, ctx);
  endLoop(ctx.instructs.length, ctx);
  return true;
}

function appendForInObjectKeys(
  table: AstTable, object: number, depth: number, keys: string[], seen: Set<string>,
): boolean {
  if (depth > 64) return false;
  for (let property = table.firstChildren[object]; property !== -1; property = table.nextSiblings[property]) {
    if (table.kinds[property] === SyntaxKind.SpreadAssignment) {
      const source = table.firstChildren[property];
      if (source === -1 || table.kinds[source] !== SyntaxKind.ObjectLiteralExpression ||
          !appendForInObjectKeys(table, source, depth + 1, keys, seen)) return false;
      continue;
    }
    if (table.kinds[property] !== SyntaxKind.PropertyAssignment &&
        table.kinds[property] !== SyntaxKind.ShorthandPropertyAssignment) return false;
    const name = table.firstChildren[property];
    if (name === -1) return false;
    let key: string;
    if (table.kinds[name] === SyntaxKind.StringLiteral) {
      key = astLiteralText(table, name);
    } else if (table.kinds[name] === SyntaxKind.NumericLiteral) {
      const numeric = numericLiteralValue(table, name);
      if (!Number.isFinite(numeric)) return false;
      key = String(numeric);
    } else if (table.kinds[name] === SyntaxKind.Identifier) {
      key = identifierTextForId(table.nameIds[name]) ?? "";
    } else return false;

    // Repeated own keys retain the first insertion position.
    if (!seen.has(key)) {
      seen.add(key);
      keys.push(key);
    }
  }
  return true;
}

function forInTableKeys(table: AstTable, iterable: number): string[] | undefined {
  const kind = table.kinds[iterable];
  if (kind === SyntaxKind.ArrayLiteralExpression) {
    const elements = arrayLiteralElements(table, iterable);
    if (elements === undefined) return undefined;
    const keys: string[] = [];
    for (let index = 0; index < elements.length; index++) keys.push(String(index));
    return keys;
  }
  if (kind !== SyntaxKind.ObjectLiteralExpression) return undefined;

  const keys: string[] = [];
  const seen = new Set<string>();
  if (!appendForInObjectKeys(table, iterable, 0, keys, seen)) return undefined;

  // ECMAScript enumerates integer-index keys in ascending order before
  // the remaining string keys, whose insertion order is preserved.
  const indices: number[] = [];
  const strings: string[] = [];
  for (let keyIndex = 0; keyIndex < keys.length; keyIndex++) {
    const key = keys[keyIndex];
    if (/^(0|[1-9][0-9]*)$/.test(key)) {
      const numeric = Number(key);
      if (numeric < 0xffff_ffff && Number.isSafeInteger(numeric)) {
        indices.push(numeric);
        continue;
      }
    }
    strings.push(key);
  }
  // Insertion-sort numeric keys without allocating an arrow callback.
  for (let index = 1; index < indices.length; index++) {
    const value = indices[index];
    let position = index - 1;
    while (position >= 0 && indices[position] > value) {
      indices[position + 1] = indices[position];
      position--;
    }
    indices[position + 1] = value;
  }
  const ordered: string[] = [];
  for (let index = 0; index < indices.length; index++) ordered.push(String(indices[index]));
  for (let index = 0; index < strings.length; index++) ordered.push(strings[index]);
  return ordered;
}



export function visitStatement(index: number, table: AstTable, ctx: CompilerContext): void {
  visit(index, table, ctx);
}

function visitTableChildren(index: number, table: AstTable, ctx: CompilerContext): void {
  for (let child = table.firstChildren[index]; child !== -1; child = table.nextSiblings[child])
    if (table.kinds[child] !== SyntaxKind.FunctionDeclaration) visit(child, table, ctx);
}

function beginLoop(ctx: CompilerContext): void {
  beginBreakScope(ctx);
  ctx.loopContinueStarts.push(ctx.loopContinueJumps.length);
}

function beginBreakScope(ctx: CompilerContext): void {
  ctx.loopBreakStarts.push(ctx.loopBreakJumps.length);
}

function endBreakScope(target: number, ctx: CompilerContext): void {
  const start = ctx.loopBreakStarts.pop()!;
  for (let i = start; i < ctx.loopBreakJumps.length; i++)
    patchJump(ctx.loopBreakJumps[i], target, ctx);
  ctx.loopBreakJumps.length = start;
}

function patchContinues(start: number, target: number, ctx: CompilerContext): void {
  for (let i = start; i < ctx.loopContinueJumps.length; i++)
    patchJump(ctx.loopContinueJumps[i], target, ctx);
  ctx.loopContinueJumps.length = start;
}

function endLoop(target: number, ctx: CompilerContext): void {
  endBreakScope(target, ctx);
  const continueStart = ctx.loopContinueStarts.pop()!;
  ctx.loopContinueJumps.length = continueStart;
}

function evaluateMaterializedObjectValue(
  dest: number, table: AstTable, value: number, ctx: CompilerContext,
): boolean {
  return expr(dest, table, ctx, value);
}

function materializeReturnObject(
  dest: number, table: AstTable, index: number, ctx: CompilerContext, layout: number,
): boolean {
  return materializeObjectLiteral(dest, table, index, ctx, evaluateMaterializedObjectValue, layout) !== undefined;
}

function emitReturnObjectBranch(
  table: AstTable, branch: number, ctx: CompilerContext, layout: number,
): boolean {
  if (table.kinds[branch] === SyntaxKind.ObjectLiteralExpression)
    return materializeReturnObject(R_RAX, table, branch, ctx, layout);
  return expr(R_RAX, table, ctx, branch);
}

export function arrowBodyValue(expression: number, table: AstTable, context: CompilerContext): boolean {
  let value = expression;
  while (table.kinds[value] === SyntaxKind.ParenthesizedExpression)
    value = table.firstChildren[value];
  const kind = value < 0 ? -1 : table.kinds[value];
  if (kind === SyntaxKind.ObjectLiteralExpression || kind === SyntaxKind.ArrayLiteralExpression) {
    addWarning(context, `source ArrowFunction concise body at byte ${table.starts[expression]} cannot return an aggregate value yet`);
    return false;
  }
  return expr(R_RAX, table, context, expression);
}

export function visit(index: number, table: AstTable, ctx: CompilerContext): void {
  const node = table;
  const kind = table.kinds[index];

  switch (kind) {
    case SyntaxKind.SourceFile: {
      const sf = table;
      ctx.callExceptionHandlerEnabled = true;
      collectFunctions(sf, ctx, false);
      visitTableChildren(index, sf, ctx);
      functionBlobs(index, sf, ctx);
      return;
    }

    case SyntaxKind.FunctionDeclaration:
      if (inFunction(ctx))
        warnUnsupported(node, "nested function declarations are not supported", ctx);
      return;

    case SyntaxKind.Block:
      if (inFunction(ctx)) {
        const cache = ctx.finallyScopeCache;
        const cached = cache?.get(index);
        if (cached !== undefined) ctx.localNameScopes.push(cached);
        else {
          const scope = pushLocalNameScope(ctx);
          if (cache) cache.set(index, scope);
        }
      }
      visitTableChildren(index, table, ctx);
      if (inFunction(ctx)) popLocalNameScope(ctx);
      return;

    case SyntaxKind.ReturnStatement: {
      if (!inFunction(ctx)) {
        addWarning(ctx, "return outside a function is not supported");
        return;
      }
      const expression = table.firstChildren[index];
      if (expression === -1) {
        movImm(R_RAX, 0, ctx);
      } else {
        const activeFunction = ctx.activeFunction;
        const returnLayout = ctx.funcReturnLayouts[activeFunction];
        if (returnLayout >= 0 && table.kinds[expression] === SyntaxKind.ObjectLiteralExpression) {
          if (!materializeReturnObject(R_RAX, table, expression, ctx, returnLayout)) return;
        } else if (returnLayout >= 0 && table.kinds[expression] === SyntaxKind.ConditionalExpression) {
          const conditionIndex = table.firstChildren[expression];
          const whenTrue = conditionIndex === -1 ? -1 : table.nextSiblings[conditionIndex];
          const whenFalse = whenTrue === -1 ? -1 : table.nextSiblings[whenTrue];
          const conditionJump = conditionIndex === -1 ? -1 : compareCondition(table, ctx, conditionIndex);
          if (conditionJump < 0 || whenTrue === -1 || whenFalse === -1) return;
          const otherwise = jccFalse(conditionJump, ctx);
          if (!emitReturnObjectBranch(table, whenTrue, ctx, returnLayout)) return;
          const done = jmp(ctx);
          patchJump(otherwise, ctx.instructs.length, ctx);
          if (!emitReturnObjectBranch(table, whenFalse, ctx, returnLayout)) return;
          patchJump(done, ctx.instructs.length, ctx);
        } else if (!expr(R_RAX, table, ctx, expression)) return;
      }
      if (!runPendingFinalizers("return", ctx, 0)) return;
      recordReturn(jmp(ctx), ctx);
      return;
    }

    case SyntaxKind.ThrowStatement: {
      const handlerIndex = ctx.exceptionJumps.length - 1;
      const handler = ctx.exceptionJumps[handlerIndex];
      if (handler !== undefined || inFunction(ctx)) {
        const expression = table.firstChildren[index];
        let errorMessage = -1;
        if (ctx.deferPluginErrors && expression >= 0 &&
            table.kinds[expression] === SyntaxKind.NewExpression) {
          const first = table.firstChildren[expression];
          const call = first >= 0 && table.kinds[first] === SyntaxKind.CallExpression ? first : -1;
          const callee = call >= 0 ? table.firstChildren[call] : first;
          const supportedErrorName = callee >= 0 &&
            table.kinds[callee] === SyntaxKind.Identifier &&
            (astTextEquals(table, callee, "Error") ||
              astTextEquals(table, callee, "RangeError") ||
              astTextEquals(table, callee, "TypeError") ||
              astTextEquals(table, callee, "SyntaxError") ||
              astTextEquals(table, callee, "ReferenceError") ||
              astTextEquals(table, callee, "URIError") ||
              astTextEquals(table, callee, "EvalError"));
          if (supportedErrorName) {
            let argument = table.nextSiblings[callee];
            while (argument >= 0 && table.kinds[argument] === SyntaxKind.TypeReference)
              argument = table.nextSiblings[argument];
            if (argument < 0) errorMessage = -2;
            else if (table.nextSiblings[argument] === -1) {
              const argumentKind = table.kinds[argument];
              if (argumentKind === SyntaxKind.StringLiteral ||
                  argumentKind === SyntaxKind.NoSubstitutionTemplateLiteral ||
                  argumentKind === SyntaxKind.TemplateExpression)
                errorMessage = argument;
            }
          }
        }
        let evaluated = false;
        if (errorMessage === -2) {
          movImm(R_RAX, 0, ctx);
          evaluated = true;
        } else if (errorMessage >= 0) {
          evaluated = expr(R_RAX, table, ctx, errorMessage);
        } else if (expression !== -1) {
          evaluated = expr(R_RAX, table, ctx, expression);
        }
        if (!evaluated) {
          addWarning(ctx, `source ThrowStatement at byte ${table.starts[index]} cannot be evaluated for propagation`);
          return;
        }
        if (handler !== undefined) {
          const handlerFinallyDepth = ctx.exceptionFinallyDepths[handlerIndex] ?? ctx.finallyStack.length;
          if (!runPendingFinalizers("throw", ctx, handlerFinallyDepth)) return;
          movImm(2, 0, ctx);
          ctx.exceptionJumps[handlerIndex].push(jmp(ctx));
          return;
        }
        if (!runPendingFinalizers("throw", ctx, 0)) return;
        movImm(2, 1, ctx);
        recordExceptionReturn(jmp(ctx), ctx);
        return;
      }
      if (!runPendingFinalizers("throw", ctx, 0)) return;
      const message = throwMessage(table, index, ctx);
      if (message !== undefined) emitThrowMessage(message, ctx);
      else if (isRuntimeStringThrow(table, index, ctx)) emitRuntimeStringThrow(ctx);
      else if (ctx.deferPluginErrors) emitThrowMessage("uncaught exception", ctx);
      else addWarning(ctx, `source ThrowStatement at byte ${table.starts[index]} is not lowered`);
      return;
    }

    case SyntaxKind.ImportDeclaration: {
      const source = sourceImport(index, table);
      const spec = source.spec;
      if (ctx.deferPluginErrors &&
          (spec === "./parser/typescript" ||
           (spec === "./plugins/index" && source.bindings.length === 0))) return;
      const specModule = isModule(spec, ctx);
      const localModule = isLocalModuleImport(table, spec, ctx);
      if (!specModule && !localModule) {
        addWarning(ctx, `source selfhost cannot lower import from "${spec}"`);
        return;
      }
      if (source.namespace && specModule) {
        const moduleSpecifiers = ctx.modules[0];
        let moduleIndex = -1;
        for (let candidateIndex = 0; candidateIndex < moduleSpecifiers.length; candidateIndex++) {
          if (moduleSpecifiers[candidateIndex] === spec) {
            moduleIndex = candidateIndex;
            break;
          }
        }
        if (moduleIndex === -1) {
          addWarning(ctx, `source namespace import from "${spec}" is not a registered plugin module`);
          return;
        }
        const memberStart = ctx.modules[2][moduleIndex];
        const memberCount = ctx.modules[3][moduleIndex];
        const memberNames = ctx.modules[4];
        const memberFunctions = ctx.modules[5];
        for (let memberOffset = 0; memberOffset < memberCount; memberOffset++) {
          const memberIndex = memberStart + memberOffset;
          const member = memberNames[memberIndex];
          const id = writeIntern(`${source.namespace}.${member}`, ctx);
          ctx.imports.push(id);
          ctx.builtins[id] = memberFunctions[memberIndex];
        }
      }
      for (let bindingIndex = 0; bindingIndex < source.bindings.length; bindingIndex++) {
        const binding = source.bindings[bindingIndex];
        const importedId = readIntern(binding.imported, ctx);
        const localId = writeIntern(binding.local, ctx);
        ctx.imports.push(localId);
        if (localModule) ctx.localImportNames.push(localId);
        else if (specModule && importedId !== -1) {
          const builtin = ctx.builtins[importedId];
          if (builtin) ctx.builtins[localId] = builtin;
        }
      }
      return;
    }

    // const x = 42 or const x = fn(...) or const y = x or const s = "a" + "b"
    case SyntaxKind.VariableStatement:
      declareVariables(table, ctx, index);
      return;

    case SyntaxKind.ForStatement: {
      let init = -1, conditionIndex = -1, increment = -1, body = -1;
      let child = table.firstChildren[index];
      if (child !== -1) {
        if (table.kinds[child] !== SyntaxKind.OmittedExpression) init = child;
        child = table.nextSiblings[child];
      }
      if (child !== -1 && table.kinds[child] !== SyntaxKind.OmittedExpression) conditionIndex = child;
      increment = child === -1 ? -1 : table.nextSiblings[child];
      if (increment !== -1 && table.kinds[increment] === SyntaxKind.OmittedExpression) increment = -1;
      const incrementNode = child === -1 ? -1 : table.nextSiblings[child];
      body = incrementNode === -1 ? -1 : table.nextSiblings[incrementNode];
      if (init !== -1) {
        if (table.kinds[init] === SyntaxKind.VariableStatement) visit(init, table, ctx);
        else step(table, ctx, table.firstChildren[init]);
      }
      const head = ctx.instructs.length;
      let exit = -1;
      if (conditionIndex !== -1) {
        const cond = resolveCondition(table, ctx, conditionIndex);
        if (!cond) {
          addWarning(ctx, `source for-loop condition at byte ${table.starts[conditionIndex]} is not lowered`);
          return;
        }
        cmp(cond.left, cond.right, ctx);
        exit = jccFalse(cond.jcc, ctx);
      }
      beginLoop(ctx);
      if (body !== -1) visit(body, table, ctx);
      const continueTarget = increment !== -1 ? ctx.instructs.length : head;
      patchContinues(ctx.loopContinueStarts[ctx.loopContinueStarts.length - 1], continueTarget, ctx);
      if (increment !== -1) step(table, ctx, increment);
      const back = jmp(ctx);
      patchJump(back, head, ctx);
      if (exit !== -1) patchJump(exit, ctx.instructs.length, ctx);
      endLoop(ctx.instructs.length, ctx);
      return;
    }

    // for (x of [..]) / for (x of "abc") — unrolled at compile time
    case SyntaxKind.ForOfStatement: {
      const loop = forOfValues(table, index, ctx);
      if (!loop) {
        if (forOfRuntimeArray(table, index, ctx)) return;
        addWarning(ctx, `source ForOfStatement at byte ${table.starts[index]} is not lowered`);
        return;
      }
      beginLoop(ctx);
      const valueCount = loop.values.length;
      for (let valueIndex = 0; valueIndex < valueCount; valueIndex++) {
        const value = loop.values[valueIndex];
        bindIteration(loop.name, value, ctx);
        const continueStart = ctx.loopContinueJumps.length;
        visit(loop.body, table, ctx);
        patchContinues(continueStart, ctx.instructs.length, ctx);
      }
      endLoop(ctx.instructs.length, ctx);
      return;
    }

    // for (x in {..}) / for (x in [..]) — keys unrolled at compile time
    case SyntaxKind.ForInStatement: {
      const initializer = table.firstChildren[index];
      const iterable = initializer === -1 ? -1 : table.nextSiblings[initializer];
      const body = iterable === -1 ? -1 : table.nextSiblings[iterable];
      let nameNode = -1;
      if (initializer !== -1 && table.kinds[initializer] === SyntaxKind.VariableStatement) {
        const declaration = table.firstChildren[initializer];
        nameNode = declaration === -1 ? -1 : table.firstChildren[declaration];
      } else if (initializer !== -1 && table.kinds[initializer] === SyntaxKind.ExpressionStatement) {
        const target = table.firstChildren[initializer];
        if (target !== -1 && table.kinds[target] === SyntaxKind.Identifier) nameNode = target;
      }
      const keys = iterable === -1 ? undefined : forInTableKeys(table, iterable);
      if (nameNode !== -1 && iterable !== -1 && body !== -1 && keys !== undefined) {
        const name = forOfName(table, nameNode);
        beginLoop(ctx);
        for (let keyIndex = 0; keyIndex < keys.length; keyIndex++) {
          const key = keys[keyIndex];
          bindIteration(name, { str: key }, ctx);
          const continueStart = ctx.loopContinueJumps.length;
          visit(body, table, ctx);
          patchContinues(continueStart, ctx.instructs.length, ctx);
        }
        endLoop(ctx.instructs.length, ctx);
        return;
      }
      addWarning(ctx, `source ForInStatement at byte ${table.starts[index]} is not lowered`);
      return;
    }

    case SyntaxKind.BreakStatement:
      if (ctx.loopBreakStarts.length) {
        if (!runPendingFinalizers("break", ctx, 0)) return;
        ctx.loopBreakJumps.push(jmp(ctx));
      } else warnUnsupported(node, "break outside a loop or switch is ignored", ctx);
      return;

    case SyntaxKind.ContinueStatement:
      if (ctx.loopContinueStarts.length) {
        if (!runPendingFinalizers("continue", ctx, 0)) return;
        ctx.loopContinueJumps.push(jmp(ctx));
      } else warnUnsupported(node, "continue outside a loop is ignored", ctx);
      return;

    case SyntaxKind.WhileStatement: {
      const conditionIndex = table.firstChildren[index];
      const body = conditionIndex === -1 ? -1 : table.nextSiblings[conditionIndex];
      const head = ctx.instructs.length;
      const condition = conditionIndex === -1 ? undefined : resolveCondition(table, ctx, conditionIndex);
      if (!condition) {
        addWarning(ctx, `source WhileStatement condition at byte ${table.starts[index]} is not lowered`);
        return;
      }
      cmp(condition.left, condition.right, ctx);
      const exit = jccFalse(condition.jcc, ctx);
      beginLoop(ctx);
      if (body !== -1) visit(body, table, ctx);
      const continueStart = ctx.loopContinueStarts[ctx.loopContinueStarts.length - 1];
      patchContinues(continueStart, head, ctx);
      const back = jmp(ctx);
      patchJump(back, head, ctx);
      patchJump(exit, ctx.instructs.length, ctx);
      endLoop(ctx.instructs.length, ctx);
      return;
    }

    case SyntaxKind.IfStatement: {
      const checkpoint = checkpointCodegen(ctx);
      const conditionIndex = table.firstChildren[index];
      const cond = resolveCondition(table, ctx, conditionIndex);
      if (!cond) {
        rollbackCodegen(ctx, checkpoint);
        addWarning(ctx, `source IfStatement condition at byte ${table.starts[index]} is not lowered`);
        return;
      }
      cmp(cond.left, cond.right, ctx);
      const skip = jccFalse(cond.jcc, ctx);
      const body = table.nextSiblings[conditionIndex];
      const elseBody = body === -1 ? -1 : table.nextSiblings[body];
      const branchWarnings = ctx.warnings.size;
      if (body !== -1) visit(body, table, ctx);
      if (ctx.warnings.size !== branchWarnings) {
        rollbackCodegen(ctx, checkpoint);
        return;
      }
      if (elseBody !== -1) {
        const done = jmp(ctx);
        patchJump(skip, ctx.instructs.length, ctx);
        const elseWarnings = ctx.warnings.size;
        visit(elseBody, table, ctx);
        if (ctx.warnings.size !== elseWarnings) {
          rollbackCodegen(ctx, checkpoint);
          return;
        }
        patchJump(done, ctx.instructs.length, ctx);
      } else patchJump(skip, ctx.instructs.length, ctx);
      return;
    }

    case SyntaxKind.TryStatement: {
      const tryBody = table.firstChildren[index];
      let next = tryBody === -1 ? -1 : table.nextSiblings[tryBody];
      let catchClause = -1;
      let catchBody = -1;
      let catchBindingName = "";
      let catchBindingIsRead = false;
      let finallyBody = -1;
      if (next !== -1 && table.kinds[next] === SyntaxKind.CatchClause) {
        catchClause = next;
        const catchFirst = table.firstChildren[catchClause];
        const hasCatchBinding = catchFirst !== -1 && table.kinds[catchFirst] !== SyntaxKind.Block;
        catchBody = hasCatchBinding ? table.nextSiblings[catchFirst] : catchFirst;
        if (catchBody === -1 || table.kinds[catchBody] !== SyntaxKind.Block) {
          addWarning(ctx, `source TryStatement at byte ${table.starts[index]} has no catch block`);
          return;
        }
        if (hasCatchBinding) {
          if (table.kinds[catchFirst] !== SyntaxKind.Identifier) {
            addWarning(ctx, `source TryStatement at byte ${table.starts[index]} has an unsupported catch binding`);
            return;
          }
          const catchBindingId = table.nameIds[catchFirst];
          catchBindingName = identifierTextForId(catchBindingId) ?? "";
          const pending = [catchBody];
          while (pending.length > 0 && !catchBindingIsRead) {
            const current = pending.pop()!;
            if (table.kinds[current] === SyntaxKind.Identifier &&
                table.nameIds[current] === catchBindingId) {
              catchBindingIsRead = true;
              break;
            }
            for (let child = table.firstChildren[current]; child !== -1; child = table.nextSiblings[child])
              pending.push(child);
          }
          if (catchBindingIsRead && ctx.activeFunction < 0) {
            addWarning(ctx, `source TryStatement at byte ${table.starts[index]} reads a catch binding outside a function`);
            return;
          }
        }
        next = table.nextSiblings[catchClause];
      }
      if (next !== -1 && table.kinds[next] === SyntaxKind.Block) {
        finallyBody = next;
        next = table.nextSiblings[finallyBody];
      }
      if (tryBody === -1 || table.kinds[tryBody] !== SyntaxKind.Block ||
          catchClause === -1 && finallyBody === -1 || next !== -1) {
        addWarning(ctx, `source TryStatement at byte ${table.starts[index]} has an unsupported clause layout`);
        return;
      }

      // Returns and loop exits emit active finalizers inline. Explicit
      // throws retain their value while crossing finalizer frames. Abrupt
      // completion inside finally overrides the pending exit and unwinds only
      // outer frames, never the finally block currently being emitted.
      if (finallyBody !== -1) {
        // At module scope, returns cannot leave a protected region. Reject
        // them before the speculative body pass so rollback cannot erase the
        // diagnostic for a top-level return.
        const rejectReturn = ctx.activeFunction < 0;
        if (containsAbruptStatement(table, tryBody, false, rejectReturn) ||
            catchBody !== -1 && containsAbruptStatement(table, catchBody, false, rejectReturn) ||
            containsAbruptStatement(table, finallyBody, false, rejectReturn)) {
          addWarning(ctx, `source TryStatement at byte ${table.starts[index]} has an abrupt path that cannot run finally safely`);
          return;
        }
      }

      if (!inFunction(ctx) && (catchClause !== -1 || finallyBody !== -1))
        saveEntryStackBase(ctx);

      const checkpoint = checkpointCodegen(ctx);
      const initialWarnings = ctx.warnings.size;
      const handlerJumps: number[] = [];
      if (finallyBody !== -1) {
        ctx.finallyStack.push({
          table,
          node: finallyBody,
          breakDepth: ctx.loopBreakStarts.length,
          continueDepth: ctx.loopContinueStarts.length,
          localScopeDepth: ctx.localNameScopes.length,
          scopeCache: new Map<number, { nameIds: number[]; slots: number[] }>(),
        });
      }
      if (catchClause !== -1) {
        ctx.exceptionJumps.push(handlerJumps);
        ctx.exceptionFinallyDepths.push(ctx.finallyStack.length);
      }
      visit(tryBody, table, ctx);
      if (catchClause !== -1) {
        ctx.exceptionJumps.pop();
        ctx.exceptionFinallyDepths.pop();
      }

      if (ctx.warnings.size !== initialWarnings) {
        rollbackCodegen(ctx, checkpoint);
        return;
      }

      if (handlerJumps.length > 0) {
        // Normal completion skips the handler; explicit throws enter it.
        const skipHandler = jmp(ctx);
        const handlerStart = ctx.instructs.length;
        for (let jumpIndex = 0; jumpIndex < handlerJumps.length; jumpIndex++)
          patchJump(handlerJumps[jumpIndex], handlerStart, ctx);
        const handlerWarnings = ctx.warnings.size;
        if (catchBindingIsRead) {
          pushLocalNameScope(ctx);
          const bindingId = writeIntern(catchBindingName, ctx);
          const bindingLocation = writeNameLocation(bindingId, ctx);
          if (bindingLocation === undefined) {
            popLocalNameScope(ctx);
            rollbackCodegen(ctx, checkpoint);
            addWarning(ctx, `source TryStatement at byte ${table.starts[index]} cannot allocate catch binding`);
            return;
          }
          const previousInteger = ctx.integerVars[bindingId] ?? 0;
          const previousFloat = ctx.floatVars[bindingId] ?? 0;
          if (thrownValuesAreIntegers(table, tryBody, ctx)) {
            setIntegerVariable(ctx, bindingId, true);
            if (bindingId < ctx.floatVars.length) ctx.floatVars[bindingId] = 0;
          }
          storeNameLocation(bindingLocation, R_RAX, ctx.functionFrame ?? undefined, ctx);
          visit(catchBody, table, ctx);
          popLocalNameScope(ctx);
          setIntegerVariable(ctx, bindingId, previousInteger === 1);
          if (bindingId < ctx.floatVars.length) ctx.floatVars[bindingId] = previousFloat;
        } else {
          visit(catchBody, table, ctx);
        }
        if (ctx.warnings.size !== handlerWarnings) {
          rollbackCodegen(ctx, checkpoint);
          return;
        }
        patchJump(skipHandler, ctx.instructs.length, ctx);
      }

      if (finallyBody !== -1) {
        // Return/break/continue paths have already emitted their own copy.
        // The current frame must be absent while lowering the normal path.
        const finallyFrame = ctx.finallyStack.pop()!;
        const previousScopeCache = ctx.finallyScopeCache;
        ctx.finallyScopeCache = finallyFrame.scopeCache;
        const finallyWarnings = ctx.warnings.size;
        visit(finallyBody, table, ctx);
        ctx.finallyScopeCache = previousScopeCache;
        if (ctx.warnings.size !== finallyWarnings) {
          rollbackCodegen(ctx, checkpoint);
          return;
        }
      }
      return;
    }

    case SyntaxKind.SwitchStatement:
      switchStatementTable(index, table, visit, ctx);
      return;

    case SyntaxKind.ExpressionStatement: {
      const expression = table.firstChildren[index];
      const warningsBefore = ctx.warnings.size;
      if (!visitExpressionStatement(expression, table, ctx) && ctx.warnings.size === warningsBefore) {
        if (table.kinds[expression] === SyntaxKind.CallExpression)
          addWarning(ctx, `source call at byte ${table.starts[expression]} is not lowered`);
        else
          addWarning(ctx, `source expression ${syntaxKindName(table.kinds[expression])} at byte ${table.starts[expression]} cannot be lowered`);
      }
      return;
    }

    // Export declarations are consumed by module linking; they have no
    // standalone machine-code effect once the module graph is resolved.
    case SyntaxKind.ExportDeclaration:
    case SyntaxKind.EmptyStatement:
    case SyntaxKind.InterfaceDeclaration:
    case SyntaxKind.TypeAliasDeclaration:
    case SyntaxKind.TypeLiteral:
    case SyntaxKind.ImportDeclaration:
      return;

    default:
      addWarning(ctx, `source ${syntaxKindName(table.kinds[index])} at byte ${table.starts[index]} is not lowered`);
      return;
  }
}
