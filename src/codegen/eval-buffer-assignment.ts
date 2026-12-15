import { SyntaxKind } from "../parser/syntax";
import type { AstTable } from "../parser/ast";
import { astText } from "./ast-text";
import type { CompilerContext } from "./context";
import { movImm, popReg, pushReg, storeElem, storeElemImm, storeElemIndexed } from "./control-flow";
import { getBuffer, bufferSize } from "./tables";
import { nameValueRegister } from "./eval-storage";

const R_RAX = 0;
const R_R10 = 10;

type TableEvaluator = (dest: number, table: AstTable, ctx: CompilerContext, index: number) => boolean;

function assignTableBufferElementValue(
  table: AstTable, arg: number, right: number, reg: number, size: number, ctx: CompilerContext,
): boolean {
  if (table.kinds[arg] === SyntaxKind.NumericLiteral) {
    const offset = Number(astText(table, arg)) * size;
    if (table.kinds[right] === SyntaxKind.NumericLiteral) {
      storeElemImm(reg, offset, Number(astText(table, right)), size, ctx);
      return true;
    }
    pushReg(reg, ctx);
    if (!evaluate(0, table, ctx, right)) {
      popReg(reg, ctx);
      return false;
    }
    popReg(reg, ctx);
    storeElem(reg, offset, 0, size, ctx);
    return true;
  }

  if (table.kinds[right] === SyntaxKind.NumericLiteral) {
    movImm(R_RAX, Number(astText(table, right)), ctx);
  } else if (!evaluate(R_RAX, table, ctx, right)) {
    return false;
  }
  pushReg(R_RAX, ctx);
  if (!evaluate(R_R10, table, ctx, arg)) {
    popReg(R_RAX, ctx);
    return false;
  }
  popReg(R_RAX, ctx);
  storeElemIndexed(reg, R_R10, R_RAX, size, ctx);
  return true;
}

function assignTableBufferSlot(table: AstTable, arg: number, right: number, buf: number, ctx: CompilerContext): boolean {
  const size = bufferSize(buf, ctx);
  return assignTableBufferRegister(table, arg, right, nameValueRegister(buf, 8, ctx), size, ctx, evaluate);
}

function assignTableBufferRegister(
  table: AstTable, arg: number, right: number, reg: number | undefined, size: number, ctx: CompilerContext,
): boolean {
  return reg !== undefined && assignTableBufferElementValue(table, arg, right, reg, size, ctx);
}

function assignTableBufferElement(table: AstTable, obj: number, arg: number, right: number, ctx: CompilerContext): boolean {
  if (table.kinds[obj] !== SyntaxKind.Identifier) return false;
  return assignTableBufferNamed(table, astText(table, obj), arg, right, ctx, evaluate);
}

function assignTableBufferNamed(table: AstTable, name: string, arg: number, right: number, ctx: CompilerContext): boolean {
  const buf = getBuffer(name, ctx);
  return buf !== -1 && assignTableBufferSlot(table, arg, right, buf, ctx, evaluate);
}

export function assignTableElement(table: AstTable, left: number, right: number, ctx: CompilerContext): boolean {
  const obj = table.firstChildren[left];
  const arg = table.nextSiblings[obj];
  return assignTableBufferElement(table, obj, arg, right, ctx, evaluate);
}

