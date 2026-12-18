import { SyntaxKind } from "../parser/syntax";
import type { AstTable } from "../parser/ast";
import { astNameId, astTextEquals } from "./ast-text";
import { numericLiteralValue as astNumericLiteralValue } from "../parser/ast";
import type { CompilerContext } from "./context";
import { movImm, popReg, pushReg, storeElem, storeElemImm, storeElemIndexed } from "./control-flow";
import { getBufferById, bufferSize } from "./tables";
import { nameValueRegister } from "./eval-storage";
import { elementDisplacement } from "./element-displacement";
import { canLowerTableElementIndex } from "./eval-element-access";

const BUFFER_ASSIGN_RAX = 0;
const R_R10 = 10;

type TableEvaluator = (dest: number, table: AstTable, ctx: CompilerContext, index: number) => boolean;
type BufferTarget = { register: number; size: number; displacement?: number };

function numericLiteralValue(table: AstTable, index: number): number {
  return astNumericLiteralValue(table, index);
}
function unsafeNumericLiteral(table: AstTable, index: number): boolean {
  const kind = table.kinds[index];
  if (kind === SyntaxKind.NumericLiteral)
    return !Number.isSafeInteger(numericLiteralValue(table, index));
  if (kind !== SyntaxKind.PrefixUnaryExpression) return false;
  const operator = table.operatorKinds[index];
  if (operator !== SyntaxKind.MinusToken && operator !== SyntaxKind.PlusToken) return false;
  const operand = table.firstChildren[index];
  if (table.kinds[operand] !== SyntaxKind.NumericLiteral) return false;
  const value = numericLiteralValue(table, operand);
  return !Number.isSafeInteger(operator === SyntaxKind.MinusToken ? -value : value);
}


function assignBufferValue(
  table: AstTable, arg: number, right: number, target: BufferTarget,
  ctx: CompilerContext, evaluate: TableEvaluator,
): boolean {
  if (table.kinds[arg] === SyntaxKind.NumericLiteral) {
    const offset = target.displacement;
    if (offset === undefined) return false;
    if (table.kinds[right] === SyntaxKind.NumericLiteral) {
      storeElemImm(target.register, offset, numericLiteralValue(table, right), target.size, ctx);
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

  // JavaScript evaluates the index before the assigned value. Keep both the
  // buffer base and computed index live while lowering the value expression.
  pushReg(target.register, ctx);
  if (!evaluate(R_R10, table, ctx, arg)) {
    popReg(target.register, ctx);
    return false;
  }
  pushReg(R_R10, ctx);
  if (table.kinds[right] === SyntaxKind.NumericLiteral) {
    movImm(BUFFER_ASSIGN_RAX, numericLiteralValue(table, right), ctx);
  } else if (!evaluate(BUFFER_ASSIGN_RAX, table, ctx, right)) {
    popReg(R_R10, ctx);
    popReg(target.register, ctx);
    return false;
  }
  popReg(R_R10, ctx);
  popReg(target.register, ctx);
  storeElemIndexed(target.register, R_R10, BUFFER_ASSIGN_RAX, target.size, ctx);
  return true;
}

export function assignTableElement(
  table: AstTable, left: number, right: number, ctx: CompilerContext, evaluate: TableEvaluator,
): boolean {
  const obj = table.firstChildren[left];
  const arg = table.nextSiblings[obj];
  if (obj < 0 || arg < 0 || !canLowerTableElementIndex(table, arg, ctx)) return false;
  if (table.kinds[obj] !== SyntaxKind.Identifier) {
    if (unsafeNumericLiteral(table, right)) return false;
    const baseReg = 8;
    const indexReg = 10;
    const valueReg = 0;
    if (!evaluate(baseReg, table, ctx, obj)) return false;
    pushReg(baseReg, ctx);
    if (!evaluate(indexReg, table, ctx, arg)) {
      popReg(baseReg, ctx);
      return false;
    }
    pushReg(indexReg, ctx);
    if (table.kinds[right] === SyntaxKind.NumericLiteral)
      movImm(valueReg, numericLiteralValue(table, right), ctx);
    else if (!evaluate(valueReg, table, ctx, right)) {
      popReg(indexReg, ctx);
      popReg(baseReg, ctx);
      return false;
    }
    popReg(indexReg, ctx);
    popReg(baseReg, ctx);
    const receiver = table.kinds[obj] === SyntaxKind.PropertyAccessExpression
      ? table.firstChildren[obj] : -1;
    const property = receiver === -1 ? -1 : table.nextSiblings[receiver];
    const size = property !== -1 && astTextEquals(table, property, "buffer") === true ? 1 : 8;
    storeElemIndexed(baseReg, indexReg, valueReg, size, ctx);
    return true;
  }
  const buf = getBufferById(astNameId(table, obj, ctx), ctx);
  if (buf === -1) return false;
  // Array slots are 64-bit integer values. Reject literals that cannot be
  // represented exactly before resolving the base (which may emit a load).
  if (unsafeNumericLiteral(table, right)) return false;
  const size = bufferSize(buf, ctx);
  const displacement = table.kinds[arg] === SyntaxKind.NumericLiteral
    ? elementDisplacement(numericLiteralValue(table, arg), size)
    : undefined;
  if (table.kinds[arg] === SyntaxKind.NumericLiteral && displacement === undefined) return false;
  const reg = nameValueRegister(buf, 8, ctx);
  return reg !== undefined && assignBufferValue(table, arg, right, { register: reg, size, displacement }, ctx, evaluate);
}
