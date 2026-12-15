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

function assignBufferValue(
  table: AstTable, arg: number, right: number, reg: number, size: number,
  ctx: CompilerContext, evaluate: TableEvaluator,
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

export function assignTableElement(
  table: AstTable, left: number, right: number, ctx: CompilerContext, evaluate: TableEvaluator,
): boolean {
  const obj = table.firstChildren[left];
  const arg = table.nextSiblings[obj];
  if (table.kinds[obj] !== SyntaxKind.Identifier) return false;
  const buf = getBuffer(astText(table, obj), ctx);
  if (buf === -1) return false;
  const size = bufferSize(buf, ctx);
  const reg = nameValueRegister(buf, 8, ctx);
  return reg !== undefined && assignBufferValue(table, arg, right, reg, size, ctx, evaluate);
}
