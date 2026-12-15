import type { CompilerContext } from "./context";
import type { AstTable } from "../parser/ast";
import { nodeLength } from "../parser/ast";
import { readUtf8 } from "../name";
import { createObjectLayout, PROP_NUMBER, PROP_OBJECT } from "./tables";
import { readNameLocation, writeIntern, writeNameId, writeNameLocation } from "../name";
import type * as ts from "typescript";
import { SyntaxKind } from "../parser/syntax";
import { identifierText } from "../parser/identifier";
import { mmap } from "./syscall";
import { registerBuffer, numericLiteral } from "./tables";
import { storeNameLocation } from "./local-storage";

function astName(table: AstTable, index: number): string {
  return readUtf8(table.source, table.starts[index], nodeLength(table, index));
}

// Return the fixed capacity for supported Bytes/Uint8Array constructor forms.
// Reject dynamic, missing, extra, fractional, unsafe, and negative capacities.
export function byteInstanceCapacity(table: AstTable, index: number): number | undefined {
  if (table.kinds[index] !== SyntaxKind.NewExpression) return undefined;
  const call = table.firstChildren[index];
  const callee = call === -1 ? -1 : table.firstChildren[call];
  const argument = callee === -1 ? -1 : table.nextSiblings[callee];
  if (call === -1 || table.kinds[call] !== SyntaxKind.CallExpression || callee === -1 ||
      table.kinds[callee] !== SyntaxKind.Identifier ||
      astName(table, callee) !== "Bytes" && astName(table, callee) !== "Uint8Array" ||
      argument === -1 || table.kinds[argument] !== SyntaxKind.NumericLiteral || table.nextSiblings[argument] !== -1) return undefined;
  const capacity = Number(readUtf8(table.source, table.starts[argument], nodeLength(table, argument)));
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

function typedArraySigned(name: string): boolean {
  return name === "Int8Array" || name === "Int16Array" || name === "Int32Array";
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
function typedArrayRegister(name: string, ctx: CompilerContext): number | undefined {
  const id = writeIntern(name, ctx);
  const location = ctx.localNames ? undefined : writeNameLocation(id, ctx);
  return location?.kind === "global" ? location.register ?? 8 : writeNameId(id, ctx);
}

function commitTypedArrayRegister(name: string, reg: number, ctx: CompilerContext): void {
  const location = readNameLocation(writeIntern(name, ctx), ctx);
  if (location?.kind === "global") storeNameLocation(location, reg, undefined, ctx);
}

// Native AST-table counterpart to allocTypedArray. The allocator is shared
// across parser paths so buffer metadata cannot diverge.
export function allocTypedArrayByName(name: string, typeName: string, count: number, ctx: CompilerContext): boolean {
  const size = typedArraySize(typeName);
  if (size === 0 || !Number.isSafeInteger(count) || count < 0 || count * size > 0x7ffff000)
    return false;

  const reg = typedArrayRegister(name, ctx);
  if (reg === undefined) return false;
  mmap(Math.max(1, count * size), reg, ctx);
  commitTypedArrayRegister(name, reg, ctx);
  registerBuffer(name, size, typedArraySigned(typeName), count, ctx);
  return true;
}


