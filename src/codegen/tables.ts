import type * as ts from "typescript";
import { SyntaxKind } from "../parser/syntax";
import { identifierText } from "../parser/identifier";
import type { AstTable } from "../parser/ast";
import type { CompilerContext } from "./context";
import { astLiteralText, astLiteralIsValid, astNameId } from "./ast-text";
import { readU32, writeU32 } from "./args";
import { readNameId, readNameLocation, readIntern, readInternText, writeIntern, writeNameLocation } from "../name";
import { mmap } from "./syscall";
import { registerRuntimeArray } from "./runtime-array-registry";
import { addImm, popReg, pushReg, storeElemImm } from "./control-flow";
import { movPatch } from "./patch";
import { loadNameLocation, storeNameLocation } from "./local-storage";

// ─── string constants ────────────────────────────────────────────────────
export function evalString(expr: ts.Expression, ctx: CompilerContext): string | null {
  switch (expr.kind) {
    case SyntaxKind.StringLiteral:
      return (expr as ts.StringLiteral).text;

    case SyntaxKind.NoSubstitutionTemplateLiteral:
      return (expr as ts.NoSubstitutionTemplateLiteral).text;

    case SyntaxKind.Identifier: {
      const name = identifierText(expr as ts.Identifier);
      const nameId = readIntern(name, ctx);
      const valueId = nameId === -1 ? undefined : readU32(ctx.stringVals, nameId);
      return valueId === undefined || valueId === 0 ? null : readInternText(valueId - 1, ctx) ?? null;
    }

    case SyntaxKind.BinaryExpression: {
      const be = expr as ts.BinaryExpression;
      if (be.operatorToken.kind === SyntaxKind.PlusToken) {
        const left = evalString(be.left, ctx);
        const right = evalString(be.right, ctx);
        if (left !== null && right !== null) {
          return left + right;
        }
      }
      return null;
    }

    case SyntaxKind.TemplateExpression: {
      const te = expr as ts.TemplateExpression;
      let result = te.head.text;
      for (const span of te.templateSpans) {
        const val = evalString(span.expression, ctx);
        if (val === null) return null;
        result += val + span.literal.text;
      }
      return result;
    }

    default:
      return null;
  }
}

export function decodeSourceString(value: string): string {
  let result = "";
  for (let index = 0; index < value.length; index++) {
    const current = value[index];
    if (current !== "\\" || index + 1 >= value.length) {
      result += current;
      continue;
    }
    const escaped = value[index + 1];
    if (escaped === "\\" || escaped === "'" || escaped === '"') {
      result += escaped;
      index++;
    } else if (escaped === "n") {
      result += "\n";
      index++;
    } else if (escaped === "r") {
      result += "\r";
      index++;
    } else if (escaped === "t") {
      result += "\t";
      index++;
    } else if (escaped === "0") {
      result += "\0";
      index++;
    } else result += current;
  }
  return result;
}
// Evaluate compile-time strings directly from the native AST table. Only
// constant string '+' trees are folded; runtime arithmetic remains rejected.
export function evalSourceString(
  table: AstTable, index: number, ctx: CompilerContext, depth = 0,
): string | undefined {
  if (index < 0 || depth > 64) return undefined;
  let node = index;
  while (table.kinds[node] === SyntaxKind.ParenthesizedExpression)
    node = table.firstChildren[node];
  const kind = table.kinds[node];

  if (kind === SyntaxKind.StringLiteral || kind === SyntaxKind.NoSubstitutionTemplateLiteral)
    return astLiteralIsValid(table, node) ? astLiteralText(table, node) : undefined;

  if (kind === SyntaxKind.Identifier) {
    const id = astNameId(table, node, ctx);
    const stored = id === -1 ? undefined : readU32(ctx.stringVals, id);
    return stored === undefined || stored === 0 ? undefined : readInternText(stored - 1, ctx);
  }

  if (kind === SyntaxKind.BinaryExpression && table.operatorKinds[node] === SyntaxKind.PlusToken) {
    const left = table.firstChildren[node];
    const right = left === -1 ? -1 : table.nextSiblings[left];
    if (left === -1 || right === -1) return undefined;
    const a = evalSourceString(table, left, ctx, depth + 1);
    const b = a === undefined ? undefined : evalSourceString(table, right, ctx, depth + 1);
    return a === undefined || b === undefined ? undefined : a + b;
  }

  if (kind === SyntaxKind.TemplateExpression) {
    const head = table.firstChildren[node];
    if (head === -1 || table.kinds[head] !== SyntaxKind.TemplateHead) return undefined;
    if (!astLiteralIsValid(table, head)) return undefined;
    let result = astLiteralText(table, head);
    for (let span = table.nextSiblings[head]; span !== -1; span = table.nextSiblings[span]) {
      if (table.kinds[span] !== SyntaxKind.TemplateSpan) return undefined;
      const expression = table.firstChildren[span];
      const tail = expression === -1 ? -1 : table.nextSiblings[expression];
      if (expression === -1 || tail === -1) return undefined;
      const value = evalSourceString(table, expression, ctx, depth + 1);
      if (value === undefined) return undefined;
      if (!astLiteralIsValid(table, tail)) return undefined;
      result += value + astLiteralText(table, tail);
    }
    return result;
  }

  return undefined;
}

// ─── buffer metadata ────────────────────────────────────────────────────
export function getBufferById(id: number, ctx: CompilerContext): number {
  return id < 0 || ctx.bufferSizes[id] === undefined ? -1 : id;
}

export function getBuffer(name: string, ctx: CompilerContext): number {
  return getBufferById(readIntern(name, ctx), ctx);
}

export function registerBufferById(id: number, size: number, signed: boolean, len: number, ctx: CompilerContext): void {
  if (id < 0) return;
  ctx.bufferSizes[id] = size;
  ctx.arrayVars[id] = 0;
  ctx.bufferSigned[id] = signed ? 1 : 0;
  ctx.bufferLengths[id] = len;
}

export function registerBuffer(name: string, size: number, signed: boolean, len: number, ctx: CompilerContext): void {
  registerBufferById(writeIntern(name, ctx), size, signed, len, ctx);
}

export function bufferSize(id: number, ctx: CompilerContext): number { return ctx.bufferSizes[id]; }
export function bufferSigned(id: number, ctx: CompilerContext): boolean { return ctx.bufferSigned[id] === 1; }
export function bufferLength(id: number, ctx: CompilerContext): number { return ctx.bufferLengths[id]; }

// Fold a literal (or negated literal) to a number.
export function numericLiteral(expr: ts.Expression | undefined): number | undefined {
  if (!expr) return undefined;
  if (expr.kind === SyntaxKind.NumericLiteral) return Number((expr as ts.NumericLiteral).text.replaceAll("_", ""));
  if (expr.kind === SyntaxKind.PrefixUnaryExpression) {
    const ue = expr as ts.PrefixUnaryExpression;
    if (ue.operator === SyntaxKind.MinusToken && ue.operand.kind === SyntaxKind.NumericLiteral)
      return -Number((ue.operand as ts.NumericLiteral).text.replaceAll("_", ""));
  }
  return undefined;
}

// Runtime arrays keep length and capacity in a 16-byte header immediately
// before the element pointer. This preserves the existing indexed-element ABI.
const ARRAY_DEFAULT_CAPACITY = 8192;

export function allocArrayValue(
  reg: number, len: number, ctx: CompilerContext, preserveRegisters = false,
): number {
  if (!Number.isInteger(reg) || reg < 0 || reg > 15 ||
      !Number.isSafeInteger(len) || len < 0 || len > 0x0ffff000)
    throw new RangeError("runtime array allocation is outside the supported range");
  const capacity = Math.max(ARRAY_DEFAULT_CAPACITY, len + 16);
  // Allocation and SoA registry insertion both use volatile registers. Keep
  // values from earlier call arguments alive while constructing nested arrays.
  const preserved: number[] = [];
  if (preserveRegisters) {
    const candidates = [0, 1, 2, 6, 7, 8, 9, 10, 11];
    for (let candidateIndex = 0; candidateIndex < candidates.length; candidateIndex++) {
      const register = candidates[candidateIndex];
      if (register !== reg) preserved.push(register);
    }
  }
  for (const register of preserved) pushReg(register, ctx);
  mmap((capacity + 2) * 8, reg, ctx);
  storeElemImm(reg, 0, len, 8, ctx);
  storeElemImm(reg, 8, capacity, 8, ctx);
  addImm(reg, 16, ctx);
  registerRuntimeArray(reg, len, capacity, ctx);
  for (let index = preserved.length - 1; index >= 0; index--)
    popReg(preserved[index], ctx);
  return reg;
}

export function allocArrayById(id: number, len: number, ctx: CompilerContext): number | undefined {
  if (id < 0) return undefined;
  const location = writeNameLocation(id, ctx);
  let reg: number | undefined;
  if (location) {
    if (location.kind === "global") reg = location.register ?? 8;
    else reg = 10;
  }
  if (reg === undefined) return undefined;
  allocArrayValue(reg, len, ctx);
  if (location) storeNameLocation(location, reg, ctx.functionFrame ?? undefined, ctx);
  registerBufferById(id, 8, false, len, ctx);
  ctx.arrayVars[id] = 1;
  return reg;
}

export function allocArray(name: string, len: number, ctx: CompilerContext): number | undefined {
  return allocArrayById(writeIntern(name, ctx), len, ctx);
}

export const PROP_UNKNOWN = 0;
export const PROP_NUMBER = 1;
export const PROP_STRING = 2;
export const PROP_OBJECT = 3;
export const PROP_BOOLEAN = 4;
export const PROP_FUNCTION = 5;
export const PROP_UNDEFINED = 6;
export const PROP_FLOAT = 7;
export const MAX_OBJECT_LAYOUTS = 4096;
export const MAX_OBJECT_PROPERTIES = 4096;
export const MAX_OBJECT_SLOTS = 65536;

// Layouts describe object shapes at compile time. Runtime values live in
// separate mmap blocks; variable ids only map names to those shape ids.
export function createObjectLayout(propertyNames: number[], ctx: CompilerContext): number {
  const ctxField_objectPropNames = ctx.objectPropNames;
  const ctxField_objectPropValues = ctx.objectPropValues;
  const ctxField_objectPropValueTypes = ctx.objectPropValueTypes;
  const ctxField_objectPropObjectIds = ctx.objectPropObjectIds;
  if (propertyNames.length > MAX_OBJECT_PROPERTIES)
    throw new RangeError(`object literal supports at most ${MAX_OBJECT_PROPERTIES} properties`);
  if (ctx.objectPropNames.length + propertyNames.length > MAX_OBJECT_SLOTS)
    throw new RangeError(`compiled objects exceed the ${MAX_OBJECT_SLOTS}-slot limit`);
  if (ctx.objectPropStarts.length >= MAX_OBJECT_LAYOUTS)
    throw new RangeError(`compiled objects exceed the ${MAX_OBJECT_LAYOUTS}-layout limit`);
  const layout = ctx.objectPropStarts.length;
  const start = ctx.objectPropNames.length;
  ctx.objectPropStarts[layout] = start;
  ctx.objectPropCounts[layout] = propertyNames.length;
  for (const property of propertyNames) {
    ctxField_objectPropNames.push(property);
    ctxField_objectPropValues.push(undefined);
    ctxField_objectPropValueTypes.push(PROP_UNKNOWN);
    ctxField_objectPropObjectIds.push(-1);
  }
  return layout;
}

function objectRegister(name: string, ctx: CompilerContext): number | undefined {
  const id = writeIntern(name, ctx);
  const location = writeNameLocation(id, ctx);
  return location?.kind === "global" ? location.register ?? 8 : location ? 10 : undefined;
}

function commitObjectRegister(name: string, reg: number, ctx: CompilerContext): void {
  const location = readNameLocation(writeIntern(name, ctx), ctx);
  if (location) storeNameLocation(location, reg, ctx.functionFrame ?? undefined, ctx);
}

export function allocObject(name: string, propertyNames: number[], ctx: CompilerContext): number | undefined {
  const reg = objectRegister(name, ctx);
  if (reg === undefined) return undefined;
  const propertyCount = propertyNames.length;
  const layout = createObjectLayout(propertyNames, ctx);
  mmap(Math.max(8, propertyCount * 8), reg, ctx);
  commitObjectRegister(name, reg, ctx);
  ctx.objectLayouts[writeIntern(name, ctx)] = layout;
  return reg;
}

function findObjectPropertySlot(start: number, count: number, propertyId: number, ctx: CompilerContext): number {
  for (let i = 0; i < count; i++)
    if (ctx.objectPropNames[start + i] === propertyId) return start + i;
  return -1;
}

export function objectPropertySlotById(layout: number, propertyId: number, ctx: CompilerContext): number {
  const start = ctx.objectPropStarts[layout];
  const count = ctx.objectPropCounts[layout];
  if (start === undefined || count === undefined || propertyId < 0) return -1;
  return findObjectPropertySlot(start, count, propertyId, ctx);
}

export function objectPropertySlot(layout: number, property: string, ctx: CompilerContext): number {
  return objectPropertySlotById(layout, readIntern(property, ctx), ctx);
}

export function objectLayoutForName(name: string, ctx: CompilerContext): number {
  const id = readIntern(name, ctx);
  return id === -1 ? -1 : (ctx.objectLayouts[id] ?? -1);
}

export function objectPropertyOffset(name: string, property: string, ctx: CompilerContext): number {
  const id = readIntern(name, ctx);
  const layout = id === -1 ? undefined : ctx.objectLayouts[id];
  if (layout === undefined) return -1;
  const slot = objectPropertySlot(layout, property, ctx);
  return slot === -1 ? -1 : (slot - ctx.objectPropStarts[layout]) * 8;
}

// Append a byte string to the data segment and return its start offset.
export function internBytes(bytes: string, ctx: CompilerContext): number {
  const ctxField_internPool = ctx.internPool;
  const id = writeIntern(bytes, ctx);
  let offset = ctx.dataOffsets[id];
  if (offset === undefined) {
    offset = ctx.internPool.length; ctxField_internPool.writeUtf8(bytes); ctxField_internPool.push(0);
    ctx.dataOffsets[id] = offset;
  }
  return offset;
}

// Materialise the runtime address of the data at `index` into `reg` via
// mov imm32 + a deferred patch (absolute, non-PIE).
export function dataAddr(reg: number, index: number, ctx: CompilerContext): void {
  movPatch(reg, index, ctx);
}

// Intern a string literal's bytes and materialise its address into `reg`.
export function stringAddr(reg: number, text: string, ctx: CompilerContext): void {
  dataAddr(reg, internBytes(text, ctx), ctx);
}

// ─── Blob ────────────────────────────────────────────────────────────────
// Minimal Blob: `new Blob([...strings])` interns the concatenated bytes into the
// data segment and points the variable's register at them. `.size` folds to the
// byte count; `.text()` / `.bytes()` hand back the data pointer. Blob members we
// do not accommodate yet (slice / stream / ...) emit a no-op instead of failing.
// Flat arrays indexed by the name's interned id: byte length / data offset /
// MIME-type offset (-1 when none). An id whose length is unset was never a blob.
export function getBlob(name: string, ctx: CompilerContext): number {
  const id = readIntern(name, ctx);
  return id === -1 || ctx.blobLengths[id] === undefined ? -1 : id;
}

function setBlob(name: string, len: number, offset: number, type: number, ctx: CompilerContext): void {
  const id = writeIntern(name, ctx);
  ctx.blobLengths[id] = len;
  ctx.blobOffsets[id] = offset;
  ctx.blobTypes[id] = type;
}

export function blobLength(id: number, ctx: CompilerContext): number { return ctx.blobLengths[id]; }
export function blobOffset(id: number, ctx: CompilerContext): number { return ctx.blobOffsets[id]; }
export function blobType(id: number, ctx: CompilerContext): number { return ctx.blobTypes[id]; }

// `new Blob([...strings][, { type }])` -> intern the bytes; bind the pointer to
// `name`. Parts must fold to compile-time strings.
function blobParts(newExpr: ts.NewExpression, ctx: CompilerContext): string | null {
  const callee = newExpr.expression;
  if (callee.kind !== SyntaxKind.Identifier ||
      identifierText(callee as ts.Identifier) !== "Blob") return null;
  const args = newExpr.arguments;
  const parts = args?.[0];
  let data = "";
  if (parts) {
    if (parts.kind !== SyntaxKind.ArrayLiteralExpression) return null;
    const elements = (parts as ts.ArrayLiteralExpression).elements;
    for (const element of elements) {
      const value = evalString(element, ctx);
      if (value === null) return null;
      data += value;
    }
  }
  return data;
}

function blobMimeType(newExpr: ts.NewExpression, ctx: CompilerContext): number {
  const args = newExpr.arguments;
  const options = args?.[1];
  let type = -1;
  if (options && options.kind === SyntaxKind.ObjectLiteralExpression) {
    const properties = (options as ts.ObjectLiteralExpression).properties;
    for (const property of properties) {
      if (property.kind !== SyntaxKind.PropertyAssignment) continue;
      const nameNode = property.name;
      let name: string | undefined;
      if (nameNode.kind === SyntaxKind.Identifier)
        name = identifierText(nameNode as ts.Identifier);
      else if (nameNode.kind === SyntaxKind.StringLiteral)
        name = (nameNode as ts.StringLiteral).text;
      if (name !== "type") continue;
      const value = evalString((property as ts.PropertyAssignment).initializer, ctx);
      if (value !== null) type = internBytes(value, ctx);
      break;
    }
  }
  return type;
}

export function allocBlob(name: string, newExpr: ts.NewExpression, ctx: CompilerContext): boolean {
  const data = blobParts(newExpr, ctx);
  if (data === null) return false;
  const type = blobMimeType(newExpr, ctx);
  const id = writeIntern(name, ctx);
  const location = writeNameLocation(id, ctx);
  let reg: number | undefined;
  if (location) {
    if (location.kind === "global") reg = location.register ?? 8;
    else reg = 10;
  }
  if (reg === undefined) return false;
  const offset = internBytes(data, ctx);
  dataAddr(reg, offset, ctx);
  if (location) storeNameLocation(location, reg, ctx.functionFrame ?? undefined, ctx);
  setBlob(name, data.length, offset, type, ctx);
  return true;
}

export function blobCall(name: string, method: string, ctx: CompilerContext): number | undefined {
  switch (method) {
    case "text":
    case "bytes":
    case "Bytes": {
      const id = readIntern(name, ctx);
      const location = readNameLocation(id, ctx);
      if (location?.kind === "global" && location.register !== undefined) return location.register;
      if (location) {
        loadNameLocation(10, location, ctx.functionFrame ?? undefined, ctx);
        return 10;
      }
      return readNameId(id, ctx);
    }
    default:
      return undefined;
  }
}

// Drop every entry in the compile-time tables. Called once per source file so
// successive compilations in the same process do not see stale bindings. The
// intern pool is left intact: ids stay stable, only the value arrays reset.
export function resetTables(ctx: CompilerContext): void {
  ctx.constantIds.length = 0;
  ctx.constantValues.length = 0;
  ctx.stringVals.length = 0;
  // Runtime string classifications may be seeded by the caller before
  // module generation; keep them while resetting derived codegen tables.
  ctx.floatVars.length = 0;
  // Undefined classifications are derived from the current module's bindings.
  ctx.undefinedVars.length = 0;
  ctx.integerVars.fill(0);
  ctx.bufferSizes.length = 0;
  ctx.arrayVars.length = 0;
  ctx.integerArrayVars.length = 0;
  ctx.bufferSigned.length = 0;
  ctx.bufferLengths.length = 0;
  ctx.objectPropStarts.length = 0;
  ctx.objectPropCounts.length = 0;
  ctx.objectPropNames.length = 0;
  ctx.objectPropValues.length = 0;
  ctx.objectLayouts.length = 0;
  ctx.objectPropRootNames.length = 0;
  ctx.objectPropRootLayouts.length = 0;
  ctx.objectPropValueTypes.length = 0;
  ctx.objectPropObjectIds.length = 0;
  ctx.blobLengths.length = 0;
  ctx.blobOffsets.length = 0;
  ctx.blobTypes.length = 0;
}
