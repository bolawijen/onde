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
type BufferTarget = { register: number; size: number };

function assignBufferValue(
  table: AstTable, arg: number, right: number, target: BufferTarget,
  ctx: CompilerContext, evaluate: TableEvaluator,
): boolean {
  if (table.kinds[arg] === SyntaxKind.NumericLiteral) {
    const offset = Number(astText(table, arg)) * target.size;
    if (table.kinds[right] === SyntaxKind.NumericLiteral) {
      storeElemImm(target.register, offset, Number(astText(table, right)), target.size, ctx);
      return true;
    }
    pushReg(target.register, ctx);
    if (!evaluate(0, table, ctx, right)) {
      popReg(target.register, ctx);
      return false;
    }
    // Restore the buffer base after evaluating the right-hand side.
    popReg(target.register, ctx);
    storeElem(target.register, offset, 0, target.size, ctx);
    return true;
  }

  // The target can be a scratch register holding a local buffer pointer.
  // Preserve it across both expression evaluations before emitting the indexed store.
  pushReg(target.register, ctx);
  if (table.kinds[right] === SyntaxKind.NumericLiteral) {
    movImm(R_RAX, Number(astText(table, right)), ctx);
  } else if (!evaluate(R_RAX, table, ctx, right)) {
    popReg(target.register, ctx);
    return false;
  }
  pushReg(R_RAX, ctx);
  if (!evaluate(R_R10, table, ctx, arg)) {
    popReg(R_RAX, ctx);
    popReg(target.register, ctx);
    return false;
  }
  popReg(R_RAX, ctx);
  popReg(target.register, ctx);
  storeElemIndexed(target.register, R_R10, R_RAX, target.size, ctx);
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
  return reg !== undefined && assignBufferValue(table, arg, right, { register: reg, size }, ctx, evaluate);
}
