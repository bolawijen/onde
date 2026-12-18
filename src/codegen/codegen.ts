import type * as ts from "typescript";
import { forEachChild, isIdentifier } from "typescript";
import { Bytes } from "../bytes";
import { SyntaxKind, syntaxKindName } from "../parser/syntax";
import { identifierText } from "../parser/identifier";
import type { CompilerContext } from "./context";
import { readIntern, readNameId, writeIntern, writeNameLocation, pushLocalNameScope, popLocalNameScope } from "../name";
import { isModule } from "../plugin";
import { addImm, cmp, cmpByteIndexedImm, cmpJccFalse, jccFalse, jmp, load, patchJump, movImm, movReg, store, subImm } from "./control-flow";
import { movPatch, patchImm32 } from "./patch";
import { exitProcess, SYS_WRITE } from "./syscall";
import { collectFunctions, functionBlobs, inFunction, recordReturn, recordExceptionReturn } from "./functions";
import { evalSourceString, resetTables } from "./tables";
import {
  R_RAX, declareVariables, assignment, expr, step,
  evalCall, resolveConditionAst as resolveCondition,
} from "./eval";
import { bindIteration, loopVarName, resolveKeys, resolveValues } from "./iteration";
import type { IterationValue } from "./iteration";
import { switchStatement, switchStatementTable } from "./switch";
import { addWarning, warnUnsupported } from "../diagnostic";
import { astLiteralText, astLiteralIsValid, identifierTextForId, numericLiteralValue } from "../parser/ast";
import type { AstTable } from "../parser/ast";
import { astNameId, astTextEquals, internAstNames } from "./ast-text";
import { visitExpressionStatement } from "./expression";
import { materializeObjectLiteral } from "./object-literal";
import { arrayLiteralElements } from "./eval-array";
import { isRuntimeStringExpression } from "./eval-runtime-strings";
import { tableTypeof } from "./call-types";
import { CMP_NE } from "./ops";
import { storeNameLocation } from "./local-storage";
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

function isCheckpointArray(value: unknown): value is unknown[] {
  if (value === null || typeof value !== "object") return false;
  return Object.getPrototypeOf(value) === Array.prototype;
}

function cloneCheckpointValue(
  value: unknown, seenObjects: object[], seenCopies: unknown[],
): unknown {
  if (value === null || typeof value !== "object") return value;
  const object = value as object;
  const previous = seenObjects.indexOf(object);
  if (previous !== -1) return seenCopies[previous];
  if (value instanceof Uint8Array) return value.slice();
  if (value instanceof Bytes) {
    const copy = Object.create(Bytes.prototype) as Bytes;
    copy.buffer = value.buffer.slice();
    copy.length = value.length;
    seenObjects[seenObjects.length] = object;
    seenCopies[seenCopies.length] = copy;
    return copy;
  }
  if (isCheckpointArray(value)) {
    const copy: unknown[] = [];
    seenObjects[seenObjects.length] = object;
    seenCopies[seenCopies.length] = copy;
    for (let index = 0; index < value.length; index++)
      copy[index] = cloneCheckpointValue(value[index], seenObjects, seenCopies);
    return copy;
  }
  const prototype = Object.getPrototypeOf(value);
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

function selfhostThrownErrorMessage(table: AstTable, throwIndex: number): number {
  const expression = table.firstChildren[throwIndex];
  if (expression < 0 || table.kinds[expression] !== SyntaxKind.NewExpression) return -1;
  const first = table.firstChildren[expression];
  const call = first >= 0 && table.kinds[first] === SyntaxKind.CallExpression ? first : -1;
  const callee = call >= 0 ? table.firstChildren[call] : first;
  if (callee < 0 || table.kinds[callee] !== SyntaxKind.Identifier) return -1;
  if (!astTextEquals(table, callee, "Error") &&
      !astTextEquals(table, callee, "RangeError") &&
      !astTextEquals(table, callee, "TypeError") &&
      !astTextEquals(table, callee, "SyntaxError") &&
      !astTextEquals(table, callee, "ReferenceError") &&
      !astTextEquals(table, callee, "URIError") &&
      !astTextEquals(table, callee, "EvalError")) return -1;
  let argument = table.nextSiblings[callee];
  while (argument >= 0 && table.kinds[argument] === SyntaxKind.TypeReference)
    argument = table.nextSiblings[argument];
  if (argument < 0) return -2;
  if (table.nextSiblings[argument] !== -1) return -1;
  const kind = table.kinds[argument];
  return kind === SyntaxKind.StringLiteral ||
    kind === SyntaxKind.NoSubstitutionTemplateLiteral ||
    kind === SyntaxKind.TemplateExpression ? argument : -1;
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
  exit: FinallyExit, ctx: CompilerContext, exceptionFinallyDepth = 0,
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

function handleCallException(ctx: CompilerContext): void {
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
    handler.push(jmp(ctx));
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
  if (table.kinds[iterable] !== SyntaxKind.ArrayLiteralExpression) return undefined;
  return forOfArrayResult(table, nameNode, iterable, ctx);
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
  const appendObjectKeys = (object: number, depth: number): boolean => {
    if (depth > 64) return false;
    for (let property = table.firstChildren[object]; property !== -1; property = table.nextSiblings[property]) {
      if (table.kinds[property] === SyntaxKind.SpreadAssignment) {
        const source = table.firstChildren[property];
        if (source === -1 || table.kinds[source] !== SyntaxKind.ObjectLiteralExpression ||
            !appendObjectKeys(source, depth + 1)) return false;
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

      // Repeated own keys do not create another for-in iteration. Keep the
      // first insertion position, including when a later spread overwrites it.
      if (!seen.has(key)) {
        seen.add(key);
        keys.push(key);
      }
    }
    return true;
  };
  if (!appendObjectKeys(iterable, 0)) return undefined;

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
  indices.sort((left, right) => left - right);
  return indices.map(String).concat(strings);
}



function visitStatement(index: number, stmt: ts.Statement | AstTable, ctx: CompilerContext): void {
  if ((stmt as AstTable).kinds) {
    visit(index, stmt as AstTable, ctx);
    return;
  }
  if (stmt.kind === SyntaxKind.Block) {
    if (inFunction(ctx)) pushLocalNameScope(ctx);
    const statements = (stmt as ts.Block).statements;
    for (let statementIndex = 0; statementIndex < statements.length; statementIndex++)
      visit(index, statements[statementIndex], ctx);
    if (inFunction(ctx)) popLocalNameScope(ctx);
  } else
    visit(index, stmt, ctx);
}

function visitTableChildren(index: number, table: AstTable, ctx: CompilerContext): void {
  for (let child = table.firstChildren[index]; child !== -1; child = table.nextSiblings[child])
    if (table.kinds[child] !== SyntaxKind.FunctionDeclaration) visit(child, table, ctx);
}

function visitNodeChildren(index: number, nodes: readonly ts.Node[], ctx: CompilerContext): void {
  for (let statementIndex = 0; statementIndex < nodes.length; statementIndex++) {
    const stmt = nodes[statementIndex];
    // Keep TypeScript nodes ordinary. A synthetic kinds array makes visit()
    // classify them as AstTable and read missing SoA columns from the node.
    if (stmt.kind !== SyntaxKind.FunctionDeclaration) visit(index, stmt, ctx);
  }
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

function parent(node, index) {
  const table = node as AstTable;
  if (table.source) {
    for (let child = table.firstChildren[0]; child !== -1; child = table.nextSiblings[child])
      if (child === index) return SyntaxKind.SourceFile;
    return -1;
  }
  return (node as ts.Node).parent.kind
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

export function visit(index: number, node: ts.Node | AstTable, ctx: CompilerContext): void {
  let table: AstTable | undefined;
  if ((node as AstTable).kinds) table = node as AstTable;
  // Direct codegen entry points (including focused codegen tests) may bypass
  // generateModulesInternal's source prepass. Intern every source identifier
  // before lowering so byte-backed lookups have the same complete name set.
  if (index === 0 && table && table.kinds[0] === SyntaxKind.SourceFile) {
    internAstNames(table, ctx);
  } else if (index === 0 && !table && (node as ts.Node).kind === SyntaxKind.SourceFile) {
    const pending: ts.Node[] = [node as ts.Node];
    while (pending.length > 0) {
      const current = pending.pop()!;
      if (isIdentifier(current)) writeIntern(identifierText(current), ctx);
      forEachChild(current, (child) => { pending.push(child); });
    }
  }
  let kind: number;
  if (table) kind = table.kinds[index];
  else kind = (node as ts.Node).kind;

  switch (kind) {
    case SyntaxKind.SourceFile: {
      const sf = node as ts.SourceFile & AstTable;
      // Exception edges are checked at user-function call sites. A module
      // stack baseline is saved lazily only when a top-level try can catch or
      // run finally; programs without try/catch keep their normal entry ABI.
      ctx.callExceptionHandler = () => handleCallException(ctx);
      collectFunctions(sf, ctx, false);
      if (sf.source) visitTableChildren(index, sf, ctx);
      else visitNodeChildren(index, sf.statements, ctx);
      functionBlobs(
        index,
        sf,
        visitStatement,
        arrowBodyValue,
        ctx,
      );
      return;
    }

    // Top-level functions are emitted as blobs from the SourceFile case.
    case SyntaxKind.FunctionDeclaration:
      if (parent(node, index) !== SyntaxKind.SourceFile)
        warnUnsupported(node, "nested function declarations are not supported", ctx);
      return;

    case SyntaxKind.Block:
      if (inFunction(ctx)) {
        const cache = ctx.finallyScopeCache;
        const cached = cache?.get(index);
        if (cached !== undefined) {
          ctx.localNameScopes.push(cached);
        } else {
          pushLocalNameScope(ctx);
          if (cache) cache.set(index, ctx.localNameScopes[ctx.localNameScopes.length - 1]);
        }
      }
      if (table) visitTableChildren(index, table, ctx);
      else visitNodeChildren(index, (node as ts.Block).statements, ctx);
      if (inFunction(ctx)) popLocalNameScope(ctx);
      return;

    case SyntaxKind.ReturnStatement: {
      const rs = node as ts.ReturnStatement;
      if (!inFunction(ctx)) {
        warnUnsupported(node, "return outside a function is not supported", ctx);
        return;
      }
      if (table) {
        const expression = table.firstChildren[index];
        if (expression === -1) {
          // A bare return has the language's undefined/zero representation.
          // Do not leak the previous value left in RAX by an earlier expression.
          movImm(R_RAX, 0, ctx);
        } else {
          const returnLayout = ctx.funcReturnLayouts[ctx.activeFunction] ?? -1;
          if (returnLayout >= 0 && table.kinds[expression] === SyntaxKind.ObjectLiteralExpression) {
            if (!materializeReturnObject(R_RAX, table, expression, ctx, returnLayout)) return;
          } else if (returnLayout >= 0 && table.kinds[expression] === SyntaxKind.ConditionalExpression) {
            const conditionIndex = table.firstChildren[expression];
            const whenTrue = conditionIndex === -1 ? -1 : table.nextSiblings[conditionIndex];
            const whenFalse = whenTrue === -1 ? -1 : table.nextSiblings[whenTrue];
            const condition = conditionIndex === -1 ? undefined : resolveCondition(table, ctx, conditionIndex);
            if (!condition || whenTrue === -1 || whenFalse === -1) return;
            cmp(condition.left, condition.right, ctx);
            const otherwise = jccFalse(condition.jcc, ctx);
            if (!emitReturnObjectBranch(table, whenTrue, ctx, returnLayout)) return;
            const done = jmp(ctx);
            patchJump(otherwise, ctx.instructs.length, ctx);
            if (!emitReturnObjectBranch(table, whenFalse, ctx, returnLayout)) return;
            patchJump(done, ctx.instructs.length, ctx);
          } else if (!expr(R_RAX, table, ctx, expression)) return;
        }
      } else if (rs.expression && !expr(R_RAX, rs.expression, ctx)) return;
      if (!runPendingFinalizers("return", ctx)) return;
      recordReturn(jmp(ctx), ctx);
      return;
    }

    case SyntaxKind.ThrowStatement: {
      const table = node as AstTable;
      if (!table.source) {
        warnUnsupported(node, "throw statements are not supported by the TypeScript frontend", ctx);
        return;
      }
      const handlerIndex = ctx.exceptionJumps.length - 1;
      const handler = handlerIndex < 0 ? undefined : ctx.exceptionJumps[handlerIndex];
      if (handler !== undefined || inFunction(ctx)) {
        const expression = table.firstChildren[index];
        const errorMessage = ctx.deferPluginErrors
          ? selfhostThrownErrorMessage(table, index) : -1;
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
          handler.push(jmp(ctx));
          return;
        }
        if (!runPendingFinalizers("throw", ctx, 0)) return;
        // Return the thrown payload in RAX and mark EDX so each caller can
        // either catch it, run its finally blocks, or propagate it further.
        movImm(2, 1, ctx);
        recordExceptionReturn(jmp(ctx), ctx);
        return;
      }

      if (!runPendingFinalizers("throw", ctx, 0)) return;
      const message = throwMessage(table, index, ctx);
      if (message !== undefined) {
        emitThrowMessage(message, ctx);
      } else if (isRuntimeStringThrow(table, index, ctx)) {
        emitRuntimeStringThrow(ctx);
      } else {
        // Arbitrary Error objects and non-string dynamic values still need a
        // general runtime formatter. Keep the selfhost fallback explicit.
        if (ctx.deferPluginErrors) emitThrowMessage("uncaught exception", ctx);
        else addWarning(ctx, `source ThrowStatement at byte ${table.starts[index]} is not lowered`);
      }
      return;
    }

    case SyntaxKind.ImportDeclaration: {
      const imp = node as ts.ImportDeclaration;
      const table = node as AstTable;
      const isSourceTable = table.source !== undefined;
      const source = isSourceTable ? sourceImport(index, table) : undefined;
      // Type-only imports are erased by the parser and never reach source codegen.
      if (imp.importClause?.isTypeOnly) return;
      const spec = source?.spec ?? (imp.moduleSpecifier as ts.StringLiteral).text;

      // These imports are compile-time dependencies of the self-hosting
      // compiler. Their modules are already loaded by the Bun bootstrap, so
      // the source compiler must not emit runtime import instructions for them.
      if (isSourceTable && ctx.deferPluginErrors &&
          (spec === "./parser/typescript" ||
           (spec === "./plugins/index" && source.bindings.length === 0))) return;

      const specModule = isModule(spec, ctx);
      const localModule = isSourceTable && isLocalModuleImport(table, spec, ctx);
      if (!specModule && !localModule) {
        if (isSourceTable) addWarning(ctx, `source selfhost cannot lower import from \"${spec}\"`);
        else warnUnsupported(node, `import from unsupported module \"${spec}\" is ignored`, ctx);
        return;
      }

      const bindings = (imp.importClause?.namedBindings as ts.NamedImports)?.elements;
      if (!bindings && imp.importClause && !imp.importClause.name)
        warnUnsupported(node, "only named plugin imports are supported", ctx);
      if (source?.namespace && specModule) {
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
      if (source) {
        for (let bindingIndex = 0; bindingIndex < source.bindings.length; bindingIndex++) {
          const binding = source.bindings[bindingIndex];
          const importedId = readIntern(binding.imported, ctx);
          const localId = writeIntern(binding.local, ctx);
          ctx.imports.push(localId);
          if (localModule) {
            ctx.localImportNames.push(localId);
          } else if (specModule && importedId !== -1) {
            const builtin = ctx.builtins[importedId];
            if (builtin) ctx.builtins[localId] = builtin;
          }
        }
      } else if (bindings) {
        for (let bindingIndex = 0; bindingIndex < bindings.length; bindingIndex++) {
          const elem = bindings[bindingIndex];
          const namedImport = identifierText(elem.name)
          ctx.imports.push(readIntern(namedImport, ctx))
        }
      }
      return;
    }

    // const x = 42 or const x = fn(...) or const y = x or const s = "a" + "b"
    case SyntaxKind.VariableStatement: {
      const table = node as AstTable;
      if (table.source) declareVariables(table, ctx, index);
      else declareVariables((node as ts.VariableStatement).declarationList, ctx);
      return;
    }

    case SyntaxKind.ForStatement: {
      const table = node as AstTable;
      const source = !!table.source;
      const fs = source ? undefined : node as ts.ForStatement;
      let init = -1, conditionIndex = -1, increment = -1, body = -1;
      if (source) {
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
      }

      // ─── init
      if (source) {
        if (init !== -1) {
          if (table.kinds[init] === SyntaxKind.VariableStatement) visit(init, table, ctx);
          else step(table, ctx, table.firstChildren[init]);
        }
      } else if (fs!.initializer) {
        if (fs!.initializer.kind === SyntaxKind.VariableDeclarationList)
          declareVariables(fs!.initializer as ts.VariableDeclarationList, ctx);
        else
          step(fs!.initializer as ts.Expression, ctx);
      }

      // ─── condition check
      const head = ctx.instructs.length;
      let exit = -1;
      const condition = source ? conditionIndex !== -1 : !!fs!.condition;
      if (condition) {
        const cond = source ? resolveCondition(table, ctx, conditionIndex) : resolveCondition(fs!.condition!, ctx);
        if (!cond) {
          if (source) addWarning(ctx, `source for-loop condition at byte ${table.starts[conditionIndex]} is not lowered`);
          else warnUnsupported(fs!.condition!, "for-loop condition is not supported; loop omitted", ctx);
          return;
        }
        cmp(cond.left, cond.right, ctx);
        exit = jccFalse(cond.jcc, ctx);
      }

      // ─── body + increment
      beginLoop(ctx);
      if (source) { if (body !== -1) visit(body, table, ctx); }
      else visitStatement(index, fs!.statement, ctx);
      const hasIncrement = source ? increment !== -1 : !!fs!.incrementor;
      const continueTarget = hasIncrement ? ctx.instructs.length : head;
      patchContinues(ctx.loopContinueStarts[ctx.loopContinueStarts.length - 1], continueTarget, ctx);
      if (source) { if (increment !== -1) step(table, ctx, increment); }
      else if (fs!.incrementor) step(fs!.incrementor, ctx);

      // ─── back-edge
      const back = jmp(ctx);
      patchJump(back, head, ctx);
      if (exit !== -1) patchJump(exit, ctx.instructs.length, ctx);
      endLoop(ctx.instructs.length, ctx);
      return;
    }

    // for (x of [..]) / for (x of "abc") — unrolled at compile time
    case SyntaxKind.ForOfStatement: {
      if ((node as AstTable).source) {
        const table = node as AstTable;
        const loop = forOfValues(table, index, ctx);
        if (!loop) {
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
      const fo = node as ts.ForOfStatement;
      const name = loopVarName(fo.initializer);
      const values = name !== undefined ? resolveValues(fo.expression, ctx) : undefined;
      if (name === undefined || !values) {
        warnUnsupported(node, "for-of initializer or iterable is not supported", ctx);
        return;
      }
      beginLoop(ctx);
      for (let valueIndex = 0; valueIndex < values.length; valueIndex++) {
        const v = values[valueIndex];
        bindIteration(name, v, ctx);
        const continueStart = ctx.loopContinueJumps.length;
        visitStatement(index, fo.statement, ctx);
        patchContinues(continueStart, ctx.instructs.length, ctx);
      }
      endLoop(ctx.instructs.length, ctx);
      return;
    }

    // for (x in {..}) / for (x in [..]) — keys unrolled at compile time
    case SyntaxKind.ForInStatement: {
      if ((node as AstTable).source) {
        const table = node as AstTable;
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
      const fi = node as ts.ForInStatement;
      const name = loopVarName(fi.initializer);
      const keys = name !== undefined ? resolveKeys(fi.expression) : undefined;
      if (name === undefined || !keys) {
        warnUnsupported(node, "for-in initializer or iterable is not supported", ctx);
        return;
      }
      beginLoop(ctx);
      for (let keyIndex = 0; keyIndex < keys.length; keyIndex++) {
        const k = keys[keyIndex];
        bindIteration(name, { str: k }, ctx);
        const continueStart = ctx.loopContinueJumps.length;
        visitStatement(index, fi.statement, ctx);
        patchContinues(continueStart, ctx.instructs.length, ctx);
      }
      endLoop(ctx.instructs.length, ctx);
      return;
    }

    case SyntaxKind.BreakStatement:
      if (ctx.loopBreakStarts.length) {
        if (!runPendingFinalizers("break", ctx)) return;
        ctx.loopBreakJumps.push(jmp(ctx));
      } else warnUnsupported(node, "break outside a loop or switch is ignored", ctx);
      return;

    case SyntaxKind.ContinueStatement:
      if (ctx.loopContinueStarts.length) {
        if (!runPendingFinalizers("continue", ctx)) return;
        ctx.loopContinueJumps.push(jmp(ctx));
      } else warnUnsupported(node, "continue outside a loop is ignored", ctx);
      return;

    case SyntaxKind.WhileStatement: {
      const table = node as AstTable;
      if (!table.source) {
        warnUnsupported(node, "while statements are not supported by the TypeScript frontend", ctx);
        return;
      }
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
      const is = node as ts.IfStatement;
      const table = node as AstTable;
      if (table.source) {
        const checkpoint = checkpointCodegen(ctx);
        const conditionIndex = table.firstChildren[index];
        const cond = resolveCondition(table, ctx, conditionIndex);
        if (!cond) {
          rollbackCodegen(ctx, checkpoint);
          addWarning(ctx, "source IfStatement condition is not lowered");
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
        } else {
          patchJump(skip, ctx.instructs.length, ctx);
        }
        return;
      }

      const checkpoint = checkpointCodegen(ctx);
      const cond = resolveCondition(is.expression, ctx);
      if (!cond) {
        rollbackCodegen(ctx, checkpoint);
        warnUnsupported(is.expression, "IfStatement condition is not supported; branch omitted", ctx);
        return;
      }

      // cmp <left>, <right>; j<not> end/else
      cmp(cond.left, cond.right, ctx);
      const skip = jccFalse(cond.jcc, ctx);

      const thenWarnings = ctx.warnings.size;
      visitStatement(index, is.thenStatement, ctx);
      if (ctx.warnings.size !== thenWarnings) {
        rollbackCodegen(ctx, checkpoint);
        return;
      }

      if (is.elseStatement) {
        const done = jmp(ctx);
        patchJump(skip, ctx.instructs.length, ctx);
        const elseWarnings = ctx.warnings.size;
        visitStatement(index, is.elseStatement, ctx);
        if (ctx.warnings.size !== elseWarnings) {
          rollbackCodegen(ctx, checkpoint);
          return;
        }
        patchJump(done, ctx.instructs.length, ctx);
      } else {
        patchJump(skip, ctx.instructs.length, ctx);
      }
      return;
    }

    case SyntaxKind.TryStatement: {
      if (!table?.source) {
        warnUnsupported(node, "TryStatement lowering requires the native parser AST", ctx);
        return;
      }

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
      if ((node as AstTable).source) {
        switchStatementTable(index, node as AstTable, visit, ctx);
      } else {
        switchStatement(node as ts.SwitchStatement, index, visit, ctx);
      }
      return;

    case SyntaxKind.ExpressionStatement: {
      const table = node as AstTable;
      if (table.source) {
        const expression = table.firstChildren[index];
        const warningsBefore = ctx.warnings.size;
        if (!visitExpressionStatement(expression, table, ctx)) {
          // Expression evaluators may already have emitted a precise warning.
          // Add the statement-level fallback only when lowering was silent.
          if (ctx.warnings.size === warningsBefore) {
            if (table.kinds[expression] === SyntaxKind.CallExpression)
              addWarning(ctx, `source call at byte ${table.starts[expression]} is not lowered`);
            else
              addWarning(ctx, `source expression ${syntaxKindName(table.kinds[expression])} at byte ${table.starts[expression]} cannot be lowered`);
          }
        }
        return;
      }
      const es = node as ts.ExpressionStatement;
      if (es.expression.kind === SyntaxKind.CallExpression) {
        evalCall(es.expression as ts.CallExpression, ctx);
      } else if (es.expression.kind === SyntaxKind.BinaryExpression) {
        if (!assignment(es.expression as ts.BinaryExpression, ctx))
          warnUnsupported(es.expression, "assignment form is not supported", ctx);
      } else warnUnsupported(es.expression, "expression statement is not supported", ctx);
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
      if ((node as AstTable).source)
        addWarning(ctx, `source ${syntaxKindName((node as AstTable).kinds[index])} at byte ${(node as AstTable).starts[index]} is not lowered`);
      else
        warnUnsupported(node, "statement or declaration is not implemented and was ignored", ctx);
      return;
  }
}
