import type * as ts from "typescript";
import type { AstTable } from "../parser/ast";
import { AST_FLAG_OPTIONAL_ACCESS } from "../parser/ast";
import { SyntaxKind } from "../parser/syntax";
import { identifierText } from "../parser/identifier";
import { astNameId, astTextEquals } from "../codegen/ast-text";
import type { CompilerContext } from "../codegen/context";
import { readIntern, readNameLocation, writeNameLocation } from "../name";
import { loadNameLocation, storeNameLocation } from "../codegen/local-storage";
import { registerBufferById } from "../codegen/tables";
import { constantNumber } from "../codegen/eval-constants";
import { ARRAY_BUFFER_KIND, loadArrayBuffer } from "./ArrayBuffer";
import { floatTableValue } from "../codegen/arith";
import {
  addImm, cmp, cmpJccFalse, jccFalse, jmp, loadByteIndexed, movImm,
  patchJump, popReg, pushReg, storeElem,
} from "../codegen/control-flow";
import { CMP_GE, CMP_LT } from "../codegen/ops";
import { exitProcess } from "../codegen/syscall";

export const DATA_VIEW_KIND = 4;

function newDataViewParts(
  table: AstTable, index: number,
): { callee: number; argument: number } | undefined {
  if (index < 0 || table.kinds[index] !== SyntaxKind.NewExpression) return undefined;
  const first = table.firstChildren[index];
  const call = first !== -1 && table.kinds[first] === SyntaxKind.CallExpression ? first : -1;
  const callee = call === -1 ? first : table.firstChildren[call];
  if (callee === -1 || table.kinds[callee] !== SyntaxKind.Identifier ||
      !astTextEquals(table, callee, "DataView")) return undefined;
  let argument = table.nextSiblings[callee];
  while (argument !== -1 &&
      (table.kinds[argument] === SyntaxKind.TypeReference ||
       table.kinds[argument] === SyntaxKind.TypeArgument))
    argument = table.nextSiblings[argument];
  return { callee, argument };
}

export function dataViewSourceId(
  table: AstTable, index: number, ctx: CompilerContext,
): number | undefined {
  const parts = newDataViewParts(table, index);
  if (!parts) return undefined;
  const source = parts.argument;
  if (source < 0 || table.nextSiblings[source] !== -1 ||
      table.kinds[source] !== SyntaxKind.Identifier) return undefined;
  const sourceId = astNameId(table, source, ctx);
  return sourceId >= 0 && ctx.arrayVars[sourceId] === ARRAY_BUFFER_KIND ? sourceId : undefined;
}

// A DataView binding aliases its ArrayBuffer pointer and carries a fixed byteLength.
export function dataViewConstruction(
  dest: number, expression: ts.Expression | AstTable, ctx: CompilerContext, index = -1,
): boolean {
  let sourceId = -1;
  if (index < 0) {
    const constructor = expression as ts.NewExpression;
    if (constructor.expression.kind !== SyntaxKind.Identifier ||
        identifierText(constructor.expression as ts.Identifier) !== "DataView" ||
        (constructor.arguments?.length ?? 0) !== 1 ||
        constructor.arguments![0].kind !== SyntaxKind.Identifier) return false;
    sourceId = readIntern(identifierText(constructor.arguments![0] as ts.Identifier), ctx);
  } else {
    sourceId = dataViewSourceId(expression as AstTable, index, ctx) ?? -1;
  }
  return sourceId >= 0 && loadArrayBuffer(dest, sourceId, ctx);
}

export function allocDataViewByIds(
  nameId: number, sourceId: number, ctx: CompilerContext,
): boolean {
  if (nameId < 0 || sourceId < 0 || ctx.arrayVars[sourceId] !== ARRAY_BUFFER_KIND ||
      ctx.bufferSizes[sourceId] !== 1) return false;
  const length = ctx.bufferLengths[sourceId];
  if (!Number.isSafeInteger(length) || length < 0) return false;
  const sourceLocation = readNameLocation(sourceId, ctx);
  const destinationLocation = writeNameLocation(nameId, ctx);
  const destination = destinationLocation?.kind === "global"
    ? destinationLocation.register ?? 8
    : destinationLocation ? 10 : undefined;
  if (!sourceLocation || !destinationLocation || destination === undefined) return false;
  loadNameLocation(destination, sourceLocation, ctx.functionFrame ?? undefined, ctx);
  storeNameLocation(destinationLocation, destination, ctx.functionFrame ?? undefined, ctx);
  registerBufferById(nameId, 1, false, length, ctx);
  ctx.arrayVars[nameId] = DATA_VIEW_KIND;
  return true;
}

type TableEvaluator = (
  dest: number, table: AstTable, ctx: CompilerContext, index: number,
) => boolean;

/** Lower only the DataView operations used by the self-host compiler. */
export function dataViewTableCall(
  dest: number, table: AstTable, callIndex: number, ctx: CompilerContext,
  evaluate?: TableEvaluator,
): boolean | undefined {
  const callee = table.firstChildren[callIndex];
  if (callee < 0 || table.kinds[callee] !== SyntaxKind.PropertyAccessExpression ||
      (table.flags[callee] & AST_FLAG_OPTIONAL_ACCESS) !== 0) return undefined;
  const receiver = table.firstChildren[callee];
  const property = receiver < 0 ? -1 : table.nextSiblings[receiver];
  if (receiver < 0 || property < 0 ||
      table.kinds[receiver] !== SyntaxKind.Identifier) return undefined;
  const receiverId = astNameId(table, receiver, ctx);
  if (receiverId < 0 || ctx.arrayVars[receiverId] !== DATA_VIEW_KIND) return undefined;
  const method = astTextEquals(table, property, "getUint8") ? "getUint8" :
    astTextEquals(table, property, "setFloat64") ? "setFloat64" : "";
  if (method === "") return undefined;
  if (!evaluate) return false;

  const firstArgument = table.nextSiblings[callee];
  const secondArgument = firstArgument < 0 ? -1 : table.nextSiblings[firstArgument];
  const thirdArgument = secondArgument < 0 ? -1 : table.nextSiblings[secondArgument];
  const length = ctx.bufferLengths[receiverId];
  const location = readNameLocation(receiverId, ctx);
  if (!location || !Number.isSafeInteger(length) || length < 0) return false;

  if (method === "getUint8") {
    if (firstArgument < 0 || secondArgument !== -1) return false;
    const base = dest === 8 ? 9 : 8;
    loadNameLocation(base, location, ctx.functionFrame ?? undefined, ctx);
    movImm(2, length, ctx);

    const candidates = [10, 11, 9, 8];
    let indexRegister = -1;
    for (let index = 0; index < candidates.length; index++) {
      const candidate = candidates[index];
      if (candidate !== base && candidate !== dest && candidate !== 2) {
        indexRegister = candidate;
        break;
      }
    }
    if (indexRegister < 0) return false;
    pushReg(base, ctx);
    pushReg(2, ctx);
    if (!evaluate(indexRegister, table, ctx, firstArgument)) {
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

  if (firstArgument < 0 || secondArgument < 0 || thirdArgument < 0 ||
      table.nextSiblings[thirdArgument] !== -1 ||
      table.kinds[thirdArgument] !== SyntaxKind.TrueKeyword) return false;
  const offset = constantNumber(table, firstArgument, ctx);
  if (offset === undefined || !Number.isSafeInteger(offset) ||
      offset < 0 || offset + 8 > length) return false;

  loadNameLocation(8, location, ctx.functionFrame ?? undefined, ctx);
  pushReg(8, ctx);
  if (!floatTableValue(9, table, secondArgument, ctx, evaluate)) {
    popReg(8, ctx);
    return false;
  }
  popReg(8, ctx);
  storeElem(8, offset, 9, 8, ctx);
  movImm(dest, 0, ctx);
  return true;
}
