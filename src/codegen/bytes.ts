import type { CompilerContext } from "./context";
import { createObjectLayout, PROP_NUMBER, PROP_OBJECT } from "./tables";
import { readIntern, writeIntern, writeNameId } from "../name";
import type * as ts from "typescript";
import { SyntaxKind } from "../parser/syntax";
import { identifierText } from "../parser/identifier";
import { mmap } from "./syscall";
import { registerBuffer, numericLiteral } from "./tables";

// Shared instance shape for Bytes and Uint8Array values stored as objects.
// The object itself contains a pointer to its byte allocation and its logical
// length; capacity is represented by the allocation size, not this field.
export function ensureByteInstanceLayout(ctx: CompilerContext, existing = -1): number | undefined {
  const bufferName = writeIntern("buffer", ctx);
  const lengthName = writeIntern("length", ctx);

  if (existing >= 0) {
    const start = ctx.objectPropStarts[existing];
    if (start === undefined || ctx.objectPropCounts[existing] !== 2 ||
        ctx.objectPropNames[start] !== bufferName ||
        ctx.objectPropNames[start + 1] !== lengthName ||
        ctx.objectPropValueTypes[start] !== PROP_OBJECT ||
        ctx.objectPropValueTypes[start + 1] !== PROP_NUMBER) return undefined;
    return existing;
  }

  const layout = createObjectLayout([bufferName, lengthName], ctx);
  const start = ctx.objectPropStarts[layout];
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

// Flat arrays indexed by the name's interned id: element width / signedness /
// element count. An id whose element width is unset was never a buffer.
export function getBuffer(name: string, ctx: CompilerContext): number {
  const id = readIntern(name, ctx);
  return id === -1 || ctx.bufferSizes[id] === undefined ? -1 : id;
}

function setBuffer(name: string, size: number, signed: boolean, len: number, ctx: CompilerContext): void {
  const id = writeIntern(name, ctx);
  ctx.bufferSizes[id] = size;
  ctx.bufferSigned[id] = signed ? 1 : 0;
  ctx.bufferLengths[id] = len;
}

export function bufferSize(id: number, ctx: CompilerContext): number { return ctx.bufferSizes[id]; }
export function bufferSigned(id: number, ctx: CompilerContext): boolean { return ctx.bufferSigned[id] === 1; }
export function bufferLength(id: number, ctx: CompilerContext): number { return ctx.bufferLengths[id]; }

// Fold a literal (or negated literal) to a number.
export function numericLiteral(expr: ts.Expression | undefined): number | undefined {
  if (!expr) return undefined;
  if (expr.kind === SyntaxKind.NumericLiteral) return Number((expr as ts.NumericLiteral).text);
  if (expr.kind === SyntaxKind.PrefixUnaryExpression) {
    const ue = expr as ts.PrefixUnaryExpression;
    if (ue.operator === SyntaxKind.MinusToken && ue.operand.kind === SyntaxKind.NumericLiteral)
      return -Number((ue.operand as ts.NumericLiteral).text);
  }
  return undefined;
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

// Native AST-table counterpart to allocTypedArray. The allocator is shared
// across parser paths so buffer metadata cannot diverge.
export function allocTypedArrayByName(name: string, typeName: string, count: number, ctx: CompilerContext): boolean {
  const size = typedArraySize(typeName);
  if (size === 0 || !Number.isSafeInteger(count) || count < 0 || count * size > 0x7ffff000)
    return false;

  const reg = writeNameId(writeIntern(name, ctx), ctx);
  if (reg === undefined) return false;

  mmap(Math.max(1, count * size), reg, ctx);
  setBuffer(name, size, typedArraySigned(typeName), count, ctx);
  return true;
}


