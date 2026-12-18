import type { CompilerContext } from "./context";
import type { AstTable } from "../parser/ast";
import { AST_FLAG_OPTIONAL_ACCESS, numericLiteralValue } from "../parser/ast";
import { internTextEquals, readIntern, readNameLocation, writeIntern, writeNameLocation } from "../name";
import { createObjectLayout, PROP_NUMBER, PROP_OBJECT } from "./tables";
import { astInternId, astNameId, astTextEquals } from "./ast-text";
import type * as ts from "typescript";
import { SyntaxKind } from "../parser/syntax";
import { identifierText } from "../parser/identifier";
import { mmap, mmapPreservingRegisters, mmapRegister } from "./syscall";
import { getBufferById, registerBufferById, numericLiteral } from "./tables";
import { constantNumber } from "./eval-constants";
import { loadNameLocation, storeNameLocation } from "./local-storage";
import { nameValueRegister } from "./eval-storage";
import { addImm, addReg, cmp, cmpJccFalse, jccFalse, jmp, load, loadByteIndexed, loadElem, movImm, movReg, patchJump, popReg, pushReg, store, storeElem, storeElemImm, storeElemIndexed, subImm } from "./control-flow";
import { CMP_GE, CMP_LT, CMP_NE } from "./ops";
import { exitProcess } from "./syscall";

// Return the fixed capacity for supported Bytes/Uint8Array constructor forms.
// Reject dynamic, missing, extra, fractional, unsafe, and negative capacities.
export function byteInstanceCapacity(table: AstTable, index: number): number | undefined {
  if (table.kinds[index] !== SyntaxKind.NewExpression) return undefined;
  const call = table.firstChildren[index];
  const callee = call === -1 ? -1 : table.firstChildren[call];
  const argument = callee === -1 ? -1 : table.nextSiblings[callee];
  if (call === -1 || table.kinds[call] !== SyntaxKind.CallExpression || callee === -1 ||
      table.kinds[callee] !== SyntaxKind.Identifier ||
      !astTextEquals(table, callee, "Bytes") && !astTextEquals(table, callee, "Uint8Array") ||
      argument === -1 || table.kinds[argument] !== SyntaxKind.NumericLiteral || table.nextSiblings[argument] !== -1) return undefined;
  const capacity = numericLiteralValue(table, argument);
  return Number.isSafeInteger(capacity) && capacity >= 0 ? capacity : undefined;
}

// Shared instance shape for Bytes and Uint8Array values stored as objects.
// The object itself contains a pointer to its byte allocation and its logical
// length; capacity is represented by the allocation size, not this field.
export function ensureByteInstanceLayout(ctx: CompilerContext, existing = -1): number | undefined {
  const bufferName = writeIntern("buffer", ctx);
  const lengthName = writeIntern("length", ctx);
  let start: number;

  if (existing >= 0) {
    start = ctx.objectPropStarts[existing];
    if (start === undefined || ctx.objectPropCounts[existing] !== 2 ||
        ctx.objectPropNames[start] !== bufferName ||
        ctx.objectPropNames[start + 1] !== lengthName ||
        ctx.objectPropValueTypes[start] !== PROP_OBJECT ||
        ctx.objectPropValueTypes[start + 1] !== PROP_NUMBER) return undefined;
    return existing;
  }

  const layout = createObjectLayout([bufferName, lengthName], ctx);
  start = ctx.objectPropStarts[layout];
  ctx.objectPropValueTypes[start] = PROP_OBJECT;
  ctx.objectPropValueTypes[start + 1] = PROP_NUMBER;
  ctx.objectPropValues[start + 1] = 0;
  return layout;
}


/**
 * Lower `new Bytes(source.length)` when source is a runtime NUL-terminated
 * UTF-8 string. Bytes uses the same 16-byte length/capacity header as dynamic
 * arrays, with one byte per element and an initially empty logical length.
 */
export function allocBytesFromCStringById(nameId: number, sourceId: number, ctx: CompilerContext): boolean {
  if (nameId < 0 || sourceId < 0) return false;
  const sourceLocation = readNameLocation(sourceId, ctx);
  if (!sourceLocation) return false;

  const sourceRegister = sourceLocation.kind === "global" && sourceLocation.register !== undefined
    ? sourceLocation.register : 8;
  if (!(sourceLocation.kind === "global" && sourceLocation.register !== undefined))
    loadNameLocation(sourceRegister, sourceLocation, ctx.functionFrame ?? undefined, ctx);

  const destination = typedArrayRegisterById(nameId, ctx);
  if (destination === undefined) return false;

  // readFileSync returns a NUL-terminated UTF-8 byte string. Count its bytes,
  // not JavaScript UTF-16 code units, so the capacity is suitable for encoding.
  movImm(10, 0, ctx);
  const scan = ctx.instructs.length;
  loadByteIndexed(11, sourceRegister, 10, ctx);
  cmp({ reg: 11 }, { imm: 0 }, ctx);
  const end = jccFalse(cmpJccFalse(CMP_NE), ctx);
  addImm(10, 1, ctx);
  patchJump(jmp(ctx), scan, ctx);
  patchJump(end, ctx.instructs.length, ctx);

  // Reserve the 16-byte header followed by exactly enough byte capacity.
  addImm(10, 16, ctx);
  pushReg(10, ctx);
  mmapRegister(10, 0, ctx);
  popReg(10, ctx);
  storeElemImm(0, 0, 0, 8, ctx);
  storeElem(0, 8, 10, 8, ctx);
  addImm(0, 16, ctx);
  movReg(destination, 0, ctx);
  commitTypedArrayRegisterById(nameId, destination, ctx);
  registerBufferById(nameId, 1, false, 0, ctx);
  ctx.arrayVars[nameId] = 1;
  return true;
}

export function allocBytesFromCString(name: string, sourceName: string, ctx: CompilerContext): boolean {
  return allocBytesFromCStringById(writeIntern(name, ctx), readIntern(sourceName, ctx), ctx);
}

export function allocDynamicBytes(name: string, capacity: number, ctx: CompilerContext): boolean {
  return allocDynamicBytesById(writeIntern(name, ctx), capacity, ctx);
}

// Allocate a growable Bytes value with a 16-byte length/capacity header.
export function allocDynamicBytesById(nameId: number, capacity: number, ctx: CompilerContext): boolean {
  if (nameId < 0 || !Number.isSafeInteger(capacity) || capacity < 0 || capacity + 16 > 0x7ffff000)
    return false;
  const reg = typedArrayRegisterById(nameId, ctx);
  if (reg === undefined) return false;
  mmap(Math.max(1, capacity + 16), reg, ctx);
  storeElemImm(reg, 0, 0, 8, ctx);
  storeElemImm(reg, 8, capacity, 8, ctx);
  addImm(reg, 16, ctx);
  commitTypedArrayRegisterById(nameId, reg, ctx);
  registerBufferById(nameId, 1, false, 0, ctx);
  ctx.arrayVars[nameId] = 1;
  return true;
}


const COMPILER_CONTEXT_INSTRUCTS_OFFSET = 8;

/** Resolve the storage slot for a Bytes field on the active compiler context. */
function contextBytesSlot(
  table: AstTable, receiver: number, ctx: CompilerContext,
): { base: number; offset: number } | undefined {
  if (table.kinds[receiver] !== SyntaxKind.PropertyAccessExpression ||
      (table.flags[receiver] & AST_FLAG_OPTIONAL_ACCESS) !== 0) return undefined;
  const root = table.firstChildren[receiver];
  const property = root === -1 ? -1 : table.nextSiblings[root];
  if (root === -1 || property === -1 || table.kinds[root] !== SyntaxKind.Identifier ||
      (!astTextEquals(table, root, "ctx") && !astTextEquals(table, root, "context")) ||
      !astTextEquals(table, property, "instructs")) return undefined;

  const rootId = astNameId(table, root, ctx);
  if (rootId < 0 || ctx.activeFunction < 0) return undefined;
  const parameterStart = ctx.funcParamStarts[ctx.activeFunction] ?? 0;
  const parameterCount = ctx.funcParamCounts[ctx.activeFunction] ?? 0;
  let isContextParameter = false;
  for (let parameter = 0; parameter < parameterCount; parameter++) {
    if (ctx.funcParamNames[parameterStart + parameter] === rootId) {
      isContextParameter = true;
      break;
    }
  }
  if (!isContextParameter) return undefined;
  const base = nameValueRegister(rootId, 8, ctx);
  return base === undefined ? undefined : { base, offset: COMPILER_CONTEXT_INSTRUCTS_OFFSET };
}

/** Lower Bytes.push(number...) for ctx.instructs without requiring class-method lowering. */
function pushContextBytes(
  table: AstTable, callIndex: number, receiver: number, ctx: CompilerContext,
  evaluate: (dest: number, table: AstTable, ctx: CompilerContext, index: number) => boolean,
): boolean | undefined {
  const slot = contextBytesSlot(table, receiver, ctx);
  if (slot === undefined) return undefined;

  const callee = table.firstChildren[callIndex];
  const argumentsList: number[] = [];
  for (let argument = table.nextSiblings[callee]; argument !== -1; argument = table.nextSiblings[argument]) {
    if (table.kinds[argument] === SyntaxKind.SpreadElement) return undefined;
    argumentsList[argumentsList.length] = argument;
  }
  if (argumentsList.length === 0) return true;

  const checkpoint = ctx.instructs.length;
  // Keep the context pointer below evaluated arguments; nested expressions may
  // freely use volatile scratch registers without losing the destination slot.
  pushReg(slot.base, ctx);
  for (const argument of argumentsList) {
    if (!evaluate(11, table, ctx, argument)) {
      ctx.instructs.length = checkpoint;
      return false;
    }
    pushReg(11, ctx);
  }

  // The byte buffer uses a 16-byte header: logical length at -16 and capacity
  // at -8. Context fields store the data pointer itself.
  load(0, 4, argumentsList.length * 8, ctx);
  load(8, 0, slot.offset, ctx);
  loadElem(9, 8, -16, 8, false, ctx);
  loadElem(10, 8, -8, 8, false, ctx);
  movReg(11, 9, ctx);
  addImm(11, argumentsList.length, ctx);
  cmp({ reg: 10 }, { reg: 11 }, ctx);
  const grow = jccFalse(cmpJccFalse(CMP_LT), ctx);

  // Grow geometrically, preserving the old pointer, length, and context slot
  // across mmap. The mapping header remains compatible with Bytes.length.
  addReg(10, 10, ctx);
  cmp({ reg: 10 }, { reg: 11 }, ctx);
  const useRequired = jccFalse(cmpJccFalse(CMP_LT), ctx);
  movReg(10, 11, ctx);
  patchJump(useRequired, ctx.instructs.length, ctx);
  addImm(10, 16, ctx);
  pushReg(0, ctx);
  pushReg(8, ctx);
  pushReg(9, ctx);
  pushReg(10, ctx);
  mmapRegister(10, 11, ctx);
  popReg(10, ctx);
  popReg(9, ctx);
  popReg(8, ctx);
  popReg(0, ctx);
  subImm(10, 16, ctx);
  storeElem(11, 0, 9, 8, ctx);
  storeElem(11, 8, 10, 8, ctx);
  addImm(11, 16, ctx);

  // Copy the old logical contents before publishing the replacement pointer.
  pushReg(0, ctx);
  movImm(0, 0, ctx);
  const copyLoop = ctx.instructs.length;
  cmp({ reg: 0 }, { reg: 9 }, ctx);
  const copyDone = jccFalse(cmpJccFalse(CMP_LT), ctx);
  loadByteIndexed(2, 8, 0, ctx);
  storeElemIndexed(11, 0, 2, 1, ctx);
  addImm(0, 1, ctx);
  patchJump(jmp(ctx), copyLoop, ctx);
  patchJump(copyDone, ctx.instructs.length, ctx);
  popReg(0, ctx);
  store(0, slot.offset, 11, ctx);
  movReg(8, 11, ctx);
  patchJump(grow, ctx.instructs.length, ctx);

  // Pop arguments in reverse order while storing to their original byte slots.
  for (let argument = argumentsList.length - 1; argument >= 0; argument--) {
    popReg(11, ctx);
    movReg(0, 9, ctx);
    addImm(0, argument, ctx);
    storeElemIndexed(8, 0, 11, 1, ctx);
  }
  addImm(9, argumentsList.length, ctx);
  storeElem(8, -16, 9, 8, ctx);
  return true;
}

/** Lower Bytes.writeUtf8(string) for a buffer created by allocBytesFromCString. */
export function bytesTableCall(
  dest: number, table: AstTable, callIndex: number, ctx: CompilerContext,
  evaluate?: (dest: number, table: AstTable, ctx: CompilerContext, index: number) => boolean,
): boolean | undefined {
  const callee = table.firstChildren[callIndex];
  if (callee === -1 || table.kinds[callee] !== SyntaxKind.PropertyAccessExpression ||
      (table.flags[callee] & AST_FLAG_OPTIONAL_ACCESS) !== 0) return undefined;
  const receiver = table.firstChildren[callee];
  const property = receiver === -1 ? -1 : table.nextSiblings[receiver];
  if (receiver === -1 || property === -1) return undefined;

  const isGetUint8 = astTextEquals(table, property, "getUint8");
  const isWriteUtf8 = astTextEquals(table, property, "writeUtf8");
  const isPush = astTextEquals(table, property, "push");
  if (isPush && evaluate) {
    const pushed = pushContextBytes(table, callIndex, receiver, ctx, evaluate);
    if (pushed !== undefined) return pushed;
  }
  const directReceiver = table.kinds[receiver] === SyntaxKind.Identifier;
  const receiverId = directReceiver ? astNameId(table, receiver, ctx) : -1;
  const bufferId = directReceiver ? getBufferById(receiverId, ctx) : -1;
  if (isGetUint8) {
    const argument = table.nextSiblings[callee];
    if (argument === -1 || table.nextSiblings[argument] !== -1 || !evaluate) return false;

    let base: number;
    let lengthSource: "header" | "bytes-object";
    if (directReceiver) {
      if (bufferId < 0 || ctx.arrayVars[bufferId] !== 1 || ctx.bufferSizes[bufferId] !== 1)
        return undefined;
      const location = readNameLocation(bufferId, ctx);
      if (!location) return false;
      base = location.kind === "global" && location.register !== undefined
        ? location.register : dest === 8 ? 9 : 8;
      if (!(location.kind === "global" && location.register !== undefined))
        loadNameLocation(base, location, ctx.functionFrame ?? undefined, ctx);
      lengthSource = "header";
    } else if (table.kinds[receiver] === SyntaxKind.PropertyAccessExpression) {
      // AstTable.source is a Bytes object { buffer, length }, not a named
      // buffer binding. Evaluate the receiver, then load its two SoA fields.
      const objectRegister = dest === 11 ? 8 : 11;
      base = objectRegister === 8 ? 9 : 8;
      if (!evaluate(objectRegister, table, ctx, receiver)) return false;
      load(base, objectRegister, 0, ctx);
      load(2, objectRegister, 8, ctx);
      lengthSource = "bytes-object";
    } else return undefined;

    const candidates = [10, 11, 9, 8];
    let indexRegister = -1;
    for (let i = 0; i < candidates.length; i++) {
      const candidate = candidates[i];
      if (candidate !== base && candidate !== dest && candidate !== 2) {
        indexRegister = candidate;
        break;
      }
    }
    if (indexRegister < 0) return false;

    if (lengthSource === "header") loadElem(2, base, -16, 8, false, ctx);
    // Evaluate an arbitrary index without allowing its scratch use to clobber
    // either the data pointer or the saved logical length.
    pushReg(base, ctx);
    pushReg(2, ctx);
    if (!evaluate(indexRegister, table, ctx, argument)) {
      popReg(2, ctx);
      popReg(base, ctx);
      return false;
    }
    popReg(2, ctx);
    popReg(base, ctx);

    cmp({ reg: indexRegister }, { imm: 0 }, ctx);
    const negative = jccFalse(cmpJccFalse(CMP_GE), ctx);
    cmp({ reg: indexRegister }, { reg: 2 }, ctx);
    const outOfRange = jccFalse(cmpJccFalse(CMP_LT), ctx);
    const valid = jmp(ctx);
    const failed = ctx.instructs.length;
    patchJump(negative, failed, ctx);
    patchJump(outOfRange, failed, ctx);
    exitProcess(ctx, 1);
    patchJump(valid, ctx.instructs.length, ctx);
    loadByteIndexed(dest, base, indexRegister, ctx);
    return true;
  }
  if (!directReceiver || !isWriteUtf8) return undefined;

  if (bufferId < 0 || ctx.arrayVars[bufferId] !== 1 || ctx.bufferSizes[bufferId] !== 1)
    return undefined;

  const source = table.nextSiblings[callee];
  if (source === -1 || table.nextSiblings[source] !== -1 ||
      table.kinds[source] !== SyntaxKind.Identifier) return false;
  const sourceId = astNameId(table, source, ctx);
  const bufferLocation = readNameLocation(bufferId, ctx);
  const sourceLocation = readNameLocation(sourceId, ctx);
  if (!bufferLocation || !sourceLocation) return false;

  loadNameLocation(8, bufferLocation, ctx.functionFrame ?? undefined, ctx);
  loadNameLocation(9, sourceLocation, ctx.functionFrame ?? undefined, ctx);
  movImm(10, 0, ctx);
  const scan = ctx.instructs.length;
  loadByteIndexed(11, 9, 10, ctx);
  cmp({ reg: 11 }, { imm: 0 }, ctx);
  const end = jccFalse(cmpJccFalse(CMP_NE), ctx);
  storeElemIndexed(8, 10, 11, 1, ctx);
  addImm(10, 1, ctx);
  patchJump(jmp(ctx), scan, ctx);
  patchJump(end, ctx.instructs.length, ctx);
  // Publish the logical length after all bytes are copied.
  storeElem(8, -16, 10, 8, ctx);
  if (dest !== 10) movReg(dest, 10, ctx);
  return true;
}

// Lower typed-array constructors used as expression values (including nested
// call arguments). The expression result is the backing pointer; named
// declarations continue to register their element width and logical length.
export function typedArrayConstruction(
  dest: number, expression: ts.Expression | AstTable, ctx: CompilerContext, index = -1,
): boolean {
  let typeName: string | undefined;
  let typeNameId = -1;
  let count: number;

  if (index < 0) {
    const constructor = expression as ts.NewExpression;
    if (constructor.expression.kind !== SyntaxKind.Identifier) return false;
    typeName = identifierText(constructor.expression as ts.Identifier);
    const args = constructor.arguments ?? [];
    if (args.length > 1) return false;
    count = args.length === 0 ? 0 : numericLiteral(args[0]);
    if (count === undefined) return false;
  } else {
    const table = expression as AstTable;
    const first = table.firstChildren[index];
    const call = first !== -1 && table.kinds[first] === SyntaxKind.CallExpression ? first : -1;
    const callee = call === -1 ? first : table.firstChildren[call];
    if (callee === -1 || table.kinds[callee] !== SyntaxKind.Identifier) return false;
    typeNameId = astInternId(table, callee, ctx);

    let argument = table.nextSiblings[callee];
    while (argument !== -1 &&
        (table.kinds[argument] === SyntaxKind.TypeReference ||
         table.kinds[argument] === SyntaxKind.TypeArgument))
      argument = table.nextSiblings[argument];
    if (argument === -1) count = 0;
    else {
      if (table.nextSiblings[argument] !== -1) return false;
      const value = constantNumber(table, argument, ctx);
      if (value === undefined) return false;
      count = value;
    }
  }

  const size = index < 0 ? typedArraySize(typeName!) : typedArraySizeById(typeNameId, ctx);
  if (size === 0 || !Number.isSafeInteger(count) || count < 0 ||
      count * size > 0x7ffff000)
    return false;
  mmapPreservingRegisters(Math.max(1, count * size), dest, ctx);
  return true;
}

function typedArraySize(name: string): number {
  switch (name) {
    case "Uint8Array":
    case "Int8Array": return 1;
    case "Uint16Array":
    case "Int16Array": return 2;
    case "Uint32Array":
    case "Int32Array": return 4;
    case "Uint64Array": return 8;
    default: return 0;
  }
}

function typedArraySizeById(id: number, ctx: CompilerContext): number {
  if (internTextEquals(id, "Uint8Array", ctx) || internTextEquals(id, "Int8Array", ctx)) return 1;
  if (internTextEquals(id, "Uint16Array", ctx) || internTextEquals(id, "Int16Array", ctx)) return 2;
  if (internTextEquals(id, "Uint32Array", ctx) || internTextEquals(id, "Int32Array", ctx)) return 4;
  if (internTextEquals(id, "Uint64Array", ctx)) return 8;
  return 0;
}

function typedArraySignedById(id: number, ctx: CompilerContext): boolean {
  return internTextEquals(id, "Int8Array", ctx) ||
    internTextEquals(id, "Int16Array", ctx) ||
    internTextEquals(id, "Int32Array", ctx);
}

// `new Uint8Array(count)` -> mmap(count * width); bind the pointer to `name`.
export function allocTypedArray(name: string, newExpr: ts.NewExpression, ctx: CompilerContext): boolean {
  const callee = newExpr.expression;
  if (callee.kind !== SyntaxKind.Identifier) return false;
  const typeName = identifierText(callee as ts.Identifier);
  if (typedArraySize(typeName) === 0) return false;

  const count = numericLiteral(newExpr.arguments?.[0]);
  if (count === undefined) return false;
  return allocTypedArrayByName(name, typeName, count, ctx);
}

// Allocate the binding separately so the AST-table lowering function keeps
// its temporary count bounded while global values remain addressable.
function typedArrayRegisterById(id: number, ctx: CompilerContext): number | undefined {
  const location = writeNameLocation(id, ctx);
  return location?.kind === "global" ? location.register ?? 8 : location ? 10 : undefined;
}

function commitTypedArrayRegisterById(id: number, reg: number, ctx: CompilerContext): void {
  const location = readNameLocation(id, ctx);
  if (location) storeNameLocation(location, reg, ctx.functionFrame ?? undefined, ctx);
}

// Source AST-table counterpart to allocTypedArray. The allocator is shared
// across parser paths so buffer metadata cannot diverge.
export function allocTypedArrayByIds(
  nameId: number, typeNameId: number, count: number, ctx: CompilerContext,
): boolean {
  const size = typedArraySizeById(typeNameId, ctx);
  if (nameId < 0 || size === 0 || !Number.isSafeInteger(count) || count < 0 || count * size > 0x7ffff000)
    return false;

  const reg = typedArrayRegisterById(nameId, ctx);
  if (reg === undefined) return false;
  mmap(Math.max(1, count * size), reg, ctx);
  commitTypedArrayRegisterById(nameId, reg, ctx);
  registerBufferById(nameId, size, typedArraySignedById(typeNameId, ctx), count, ctx);
  return true;
}

export function allocTypedArrayByName(name: string, typeName: string, count: number, ctx: CompilerContext): boolean {
  return allocTypedArrayByIds(writeIntern(name, ctx), writeIntern(typeName, ctx), count, ctx);
}


