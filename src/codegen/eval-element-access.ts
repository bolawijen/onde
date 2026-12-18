import type * as ts from "typescript";
import { SyntaxKind } from "../parser/syntax";
import { identifierText } from "../parser/identifier";
import { AST_FLAG_OPTIONAL_ACCESS, numericLiteralValue } from "../parser/ast";
import type { AstTable } from "../parser/ast";
import { readIntern, readNameId, readNameLocation, readNumericConstant, writeIntern } from "../name";
import { astNameId, astTextEquals } from "./ast-text";
import type { CompilerContext } from "./context";
import {
  addReg, cmp, cmpJccFalse, divMod, imulReg, jccFalse, jmp,
  loadElem, loadElemIndexed, movImm, movReg, neg, patchJump, popReg, pushReg, subReg,
} from "./control-flow";
import { bitwiseReg, JS_SHIFT_COUNT_MASK } from "./bitwise";
import type { BitwiseOp } from "./bitwise";
import { CMP_GE } from "./ops";
import { bunArg, bunArgIndex } from "./calls";
import { getBuffer, getBufferById, bufferSize, bufferSigned, evalString, objectPropertySlotById } from "./tables";
import { stringChar } from "./string";
import { nameValueRegister } from "./eval-storage";
import { loadNameLocation } from "./local-storage";
import { argvIndex } from "./eval-strings";
import { elementDisplacement } from "./element-displacement";
import { staticElementPropertyKey } from "./element-property-key";
import { objectValueLayout } from "./eval-object-layout";

type TableEvaluator = (dest: number, table: AstTable, ctx: CompilerContext, index: number) => boolean;

function numericIndexLiteral(text: string): number | undefined {
  const value = Number(text.replaceAll("_", ""));
  return Number.isSafeInteger(value) ? value : undefined;
}

function safeIndexArithmetic(
  left: number, right: number,
  operator: typeof SyntaxKind.PlusToken | typeof SyntaxKind.MinusToken | typeof SyntaxKind.AsteriskToken,
): number | undefined {
  const value = operator === SyntaxKind.PlusToken ? left + right :
    operator === SyntaxKind.MinusToken ? left - right : left * right;
  return Number.isSafeInteger(value) ? value : undefined;
}

function safeIndexDivision(left: number, right: number): number | undefined {
  if (right === 0) return undefined;
  const value = left / right;
  return Number.isSafeInteger(value) ? value : undefined;
}

function safeIndexBitwise(left: number, right: number, operator: BitwiseOp): number | undefined {
  if (!Number.isSafeInteger(left) || !Number.isSafeInteger(right)) return undefined;
  // Onde's native array indexes use signed 64-bit integer arithmetic. Do not
  // apply JavaScript ToInt32 to these packed-index constant expressions.
  const a = BigInt(left);
  const b = BigInt(right);
  const result = operator === SyntaxKind.AmpersandToken ? a & b :
    operator === SyntaxKind.BarToken ? a | b : a ^ b;
  const value = Number(result);
  return Number.isSafeInteger(value) ? value : undefined;
}

function safeIndexNot(value: number): number | undefined {
  if (!Number.isSafeInteger(value)) return undefined;
  const result = Number(~BigInt(value));
  return Number.isSafeInteger(result) ? result : undefined;
}

function tableNumericIndexLiteral(table: AstTable, node: number): number | undefined {
  const value = numericLiteralValue(table, node);
  return Number.isSafeInteger(value) ? value : undefined;
}

function tableIndexConstant(table: AstTable, node: number, ctx: CompilerContext): number | undefined {
  const kind = table.kinds[node];
  if (kind === SyntaxKind.NumericLiteral) return tableNumericIndexLiteral(table, node);
  if (kind === SyntaxKind.Identifier) return readNumericConstant(astNameId(table, node, ctx), ctx);
  const child = table.firstChildren[node];
  if (child === -1) return undefined;
  if (kind === SyntaxKind.ParenthesizedExpression) return tableIndexConstant(table, child, ctx);
  if (kind === SyntaxKind.PrefixUnaryExpression) {
    const value = tableIndexConstant(table, child, ctx);
    const operator = table.operatorKinds[node];
    if (value === undefined) return undefined;
    if (operator === SyntaxKind.PlusToken) return value;
    if (operator === SyntaxKind.MinusToken) return -value;
    if (operator === SyntaxKind.TildeToken) return safeIndexNot(value);
  }
  if (kind === SyntaxKind.BinaryExpression) {
    const right = table.nextSiblings[child];
    if (right === -1) return undefined;
    const leftValue = tableIndexConstant(table, child, ctx);
    const rightValue = tableIndexConstant(table, right, ctx);
    if (leftValue === undefined || rightValue === undefined) return undefined;
    switch (table.operatorKinds[node]) {
      case SyntaxKind.PlusToken: return safeIndexArithmetic(leftValue, rightValue, SyntaxKind.PlusToken);
      case SyntaxKind.MinusToken: return safeIndexArithmetic(leftValue, rightValue, SyntaxKind.MinusToken);
      case SyntaxKind.AsteriskToken: return safeIndexArithmetic(leftValue, rightValue, SyntaxKind.AsteriskToken);
      case SyntaxKind.SlashToken: return safeIndexDivision(leftValue, rightValue);
      case SyntaxKind.PercentToken: return rightValue !== 0 && rightValue !== -1 ? leftValue % rightValue : undefined;
      case SyntaxKind.AmpersandToken: return safeIndexBitwise(leftValue, rightValue, SyntaxKind.AmpersandToken);
      case SyntaxKind.BarToken: return safeIndexBitwise(leftValue, rightValue, SyntaxKind.BarToken);
      case SyntaxKind.CaretToken: return safeIndexBitwise(leftValue, rightValue, SyntaxKind.CaretToken);
      // JavaScript masks every shift count to the low five bits, including negatives.
      case SyntaxKind.LessThanLessThanToken: return leftValue << (rightValue & JS_SHIFT_COUNT_MASK);
      case SyntaxKind.GreaterThanGreaterThanToken: return leftValue >> (rightValue & JS_SHIFT_COUNT_MASK);
      case SyntaxKind.GreaterThanGreaterThanGreaterThanToken: return leftValue >>> (rightValue & JS_SHIFT_COUNT_MASK);
      default: return undefined;
    }
  }
  return undefined;
}

function isSafeTableModuloDivisor(table: AstTable, node: number, ctx: CompilerContext): boolean {
  const value = tableIndexConstant(table, node, ctx);
  return value !== undefined && Number.isSafeInteger(value) && value !== 0 && value !== -1;
}

export function canLowerTableElementIndex(table: AstTable, node: number, ctx: CompilerContext): boolean {
  const kind = table.kinds[node];
  if (kind === SyntaxKind.NumericLiteral) return tableNumericIndexLiteral(table, node) !== undefined;
  if (kind === SyntaxKind.Identifier) {
    const id = astNameId(table, node, ctx);
    const constant = readNumericConstant(id, ctx);
    return constant !== undefined ? Number.isSafeInteger(constant) :
      id >= 0 && !ctx.floatVars[id] &&
      (readNameLocation(id, ctx) !== undefined || readNameId(id, ctx) !== undefined);
  }
  if (kind === SyntaxKind.ElementAccessExpression) {
    if ((table.flags[node] & AST_FLAG_OPTIONAL_ACCESS) !== 0) return false;
    const object = table.firstChildren[node];
    const argument = object === -1 ? -1 : table.nextSiblings[object];
    if (object === -1 || argument === -1 ||
        !canLowerTableElementIndex(table, argument, ctx)) return false;
    const objectKind = table.kinds[object];
    if (objectKind === SyntaxKind.Identifier)
      return getBufferById(astNameId(table, object, ctx), ctx) !== -1 || argvIndex(table, node) !== undefined;
    return objectKind === SyntaxKind.PropertyAccessExpression ||
      objectKind === SyntaxKind.ElementAccessExpression;
  }
  const child = table.firstChildren[node];
  if (child === -1) return false;
  if (kind === SyntaxKind.ParenthesizedExpression) return canLowerTableElementIndex(table, child, ctx);
  if (kind === SyntaxKind.PrefixUnaryExpression) {
    const operator = table.operatorKinds[node];
    return (operator === SyntaxKind.PlusToken || operator === SyntaxKind.MinusToken ||
      operator === SyntaxKind.TildeToken) &&
      canLowerTableElementIndex(table, child, ctx);
  }
  if (kind === SyntaxKind.BinaryExpression) {
    const right = table.nextSiblings[child];
    const operator = table.operatorKinds[node];
    const shiftConstant = operator === SyntaxKind.LessThanLessThanToken ||
      operator === SyntaxKind.GreaterThanGreaterThanToken ||
      operator === SyntaxKind.GreaterThanGreaterThanGreaterThanToken
      ? tableIndexConstant(table, node, ctx) !== undefined
      : true;
    return right !== -1 && (
      operator === SyntaxKind.PlusToken || operator === SyntaxKind.MinusToken ||
      operator === SyntaxKind.AsteriskToken || operator === SyntaxKind.SlashToken ||
      operator === SyntaxKind.PercentToken || operator === SyntaxKind.AmpersandToken ||
      operator === SyntaxKind.BarToken || operator === SyntaxKind.CaretToken ||
      (operator === SyntaxKind.LessThanLessThanToken ||
       operator === SyntaxKind.GreaterThanGreaterThanToken ||
       operator === SyntaxKind.GreaterThanGreaterThanGreaterThanToken) && shiftConstant) &&
      !(operator === SyntaxKind.SlashToken && tableIndexConstant(table, right, ctx) === 0) &&
      !(operator === SyntaxKind.SlashToken && tableIndexConstant(table, child, ctx) !== undefined &&
        tableIndexConstant(table, right, ctx) !== undefined &&
        safeIndexDivision(tableIndexConstant(table, child, ctx)!, tableIndexConstant(table, right, ctx)!) === undefined) &&
      !(operator === SyntaxKind.PercentToken && !isSafeTableModuloDivisor(table, right, ctx)) &&
      canLowerTableElementIndex(table, child, ctx) &&
      canLowerTableElementIndex(table, right, ctx);
  }
  return false;
}


function tableObjectElementAccess(
  dest: number,
  table: AstTable,
  object: number,
  argument: number,
  ctx: CompilerContext,
  evaluate: TableEvaluator,
): boolean | undefined {
  const key = staticElementPropertyKey(table, argument, ctx);
  if (key === undefined) return undefined;
  const layout = objectValueLayout(table, object, ctx);
  if (layout < 0) return undefined;

  const propertyId = writeIntern(key, ctx);
  const slot = objectPropertySlotById(layout, propertyId, ctx);
  if (slot < 0) {
    // Ordinary object literals have no own property at this key. Avoid
    // silently returning undefined for Object.prototype members.
    if ([
      "__defineGetter__", "__defineSetter__", "__lookupGetter__", "__lookupSetter__",
      "__proto__", "constructor", "hasOwnProperty", "isPrototypeOf",
      "propertyIsEnumerable", "toLocaleString", "toString", "valueOf",
    ].includes(key)) return false;
    movImm(dest, 0, ctx);
    return true;
  }

  const baseRegister = dest === 8 ? 9 : 8;
  let base: number | undefined;
  if (table.kinds[object] === SyntaxKind.Identifier) {
    base = nameValueRegister(astNameId(table, object, ctx), baseRegister, ctx);
  } else if (evaluate(baseRegister, table, ctx, object)) {
    base = baseRegister;
  }
  if (base === undefined || base === dest) return false;

  const offset = (slot - ctx.objectPropStarts[layout]) * 8;
  if (!Number.isSafeInteger(offset) || offset < -0x80000000 || offset > 0x7fffffff)
    return false;
  loadElem(dest, base, offset, 8, false, ctx);
  return true;
}

/**
 * Returns the load width for AST-table typed-array columns. Positive widths
 * are zero-extended; negative widths are sign-extended. Unlisted properties
 * retain the existing eight-byte number-array/object representation.
 */
export function typedArrayElementWidth(table: AstTable, object: number): number | undefined {
  if (table.kinds[object] !== SyntaxKind.PropertyAccessExpression) return undefined;
  const receiver = table.firstChildren[object];
  const property = receiver < 0 ? -1 : table.nextSiblings[receiver];
  if (receiver < 0 || property < 0 || table.kinds[receiver] !== SyntaxKind.Identifier) return undefined;
  // CompilerContext stores parameter-layout states in a Uint8Array; keep
  // indexed reads/writes byte-sized instead of using the generic word default.
  if (astTextEquals(table, receiver, "ctx") === true ||
      astTextEquals(table, receiver, "context") === true) {
    if (astTextEquals(table, property, "funcParamLayoutStates") === true) return 1;
    return undefined;
  }
  // These fixed-size columns belong to the canonical AstTable record. Do not
  // infer a typed-array width from an unrelated object's similarly named field.
  if (astTextEquals(table, receiver, "table") !== true &&
      astTextEquals(table, receiver, "ast") !== true &&
      astTextEquals(table, receiver, "source") !== true &&
      astTextEquals(table, receiver, "entry") !== true) return undefined;

  if (astTextEquals(table, property, "kinds") === true ||
      astTextEquals(table, property, "operatorKinds") === true) return 2;
  if (astTextEquals(table, property, "firstChildren") === true ||
      astTextEquals(table, property, "nextSiblings") === true ||
      astTextEquals(table, property, "nameIds") === true ||
      astTextEquals(table, property, "parameterInitializers") === true ||
      astTextEquals(table, property, "tails") === true ||
      astTextEquals(table, property, "owners") === true) return -4;
  if (astTextEquals(table, property, "starts") === true ||
      astTextEquals(table, property, "literalStarts") === true ||
      astTextEquals(table, property, "literalLengths") === true ||
      astTextEquals(table, property, "ends") === true) return 4;
  if (astTextEquals(table, property, "literalValid") === true ||
      astTextEquals(table, property, "parameterTypes") === true ||
      astTextEquals(table, property, "returnTypes") === true ||
      astTextEquals(table, property, "flags") === true) return 1;
  if (astTextEquals(table, property, "numericValues") === true) return 8;
  return undefined;
}

export function tableElementLoadWidth(table: AstTable, object: number): number {
  const typedWidth = typedArrayElementWidth(table, object);
  if (typedWidth !== undefined) return typedWidth;
  if (table.kinds[object] === SyntaxKind.PropertyAccessExpression) {
    const receiver = table.firstChildren[object];
    const property = receiver < 0 ? -1 : table.nextSiblings[receiver];
    if (property >= 0 && astTextEquals(table, property, "buffer") === true) return 1;
  }
  return 8;
}

export function tableElementAccess(
  dest: number, table: AstTable, index: number, ctx: CompilerContext, evaluate: TableEvaluator,
): boolean {
  if ((table.flags[index] & AST_FLAG_OPTIONAL_ACCESS) !== 0) return false;

  const argumentIndex = argvIndex(table, index);
  if (argumentIndex !== undefined) {
    bunArg(dest, argumentIndex, ctx);
    return true;
  }

  const obj = table.firstChildren[index];
  if (obj < 0) return false;
  const arg = table.nextSiblings[obj];
  if (arg < 0) return false;

  const objectProperty = tableObjectElementAccess(dest, table, obj, arg, ctx, evaluate);
  if (objectProperty !== undefined) return objectProperty;

  // Selfhost code indexes context-owned arrays and Bytes buffers through
  // receivers such as ctx.patchIndexes and ctx.instructs.buffer.
  if (table.kinds[obj] !== SyntaxKind.Identifier) {
    if (!canLowerTableElementIndex(table, arg, ctx)) return false;
    const baseReg = dest === 8 ? 9 : 8;
    const indexReg = dest === 10 ? 11 : 10;
    if (!evaluate(baseReg, table, ctx, obj)) return false;
    pushReg(baseReg, ctx);
    if (!evaluate(indexReg, table, ctx, arg)) {
      popReg(baseReg, ctx);
      return false;
    }
    popReg(baseReg, ctx);
    const width = tableElementLoadWidth(table, obj);
    const size = width < 0 ? -width : width;
    loadElemIndexed(dest, baseReg, indexReg, size, width < 0, ctx);
    return true;
  }
  if (table.kinds[obj] !== SyntaxKind.Identifier) return false;

  const objectId = astNameId(table, obj, ctx);
  if (ctx.arrayVars[objectId] === 2) {
    // The forwarded Bun.argv pointer addresses argc; argv[1] is the process
    // executable and argv[2] is the first user-supplied argument.
    const constantIndex = tableIndexConstant(table, arg, ctx);
    if (constantIndex === undefined || constantIndex < 1) return false;
    const displacement = elementDisplacement(constantIndex, 8);
    if (displacement === undefined) return false;
    const base = nameValueRegister(objectId, dest === 10 ? 11 : 10, ctx);
    if (base === undefined || base === dest) return false;

    loadElem(dest, base, 0, 8, false, ctx);
    cmp({ reg: dest }, { imm: constantIndex }, ctx);
    const missing = jccFalse(cmpJccFalse(CMP_GE), ctx);
    loadElem(dest, base, displacement, 8, false, ctx);
    const done = jmp(ctx);
    patchJump(missing, ctx.instructs.length, ctx);
    movImm(dest, 0, ctx);
    patchJump(done, ctx.instructs.length, ctx);
    return true;
  }

  const buf = getBufferById(astNameId(table, obj, ctx), ctx);
  if (buf === -1) return false;

  if (!canLowerTableElementIndex(table, arg, ctx)) return false;

  const size = bufferSize(buf, ctx);
  const signed = bufferSigned(buf, ctx);
  const constantIndex = tableIndexConstant(table, arg, ctx);
  const displacement = constantIndex === undefined ? undefined : elementDisplacement(constantIndex, size);
  // A direct fixed-array literal index must fit the displacement encoding.
  // Computed constants can still use the full-width index register path below.
  if (ctx.arrayVars[buf] === 1 && table.kinds[arg] === SyntaxKind.NumericLiteral &&
      constantIndex !== undefined && displacement === undefined) return false;
  const reg = nameValueRegister(buf, 8, ctx);
  if (reg === undefined) return false;

  if (displacement !== undefined) {
    loadElem(dest, reg, displacement, size, signed, ctx);
    return true;
  }

  const idx = dest === 10 ? 11 : 10;
  const idxReg = table.kinds[arg] === SyntaxKind.Identifier
    ? nameValueRegister(astNameId(table, arg, ctx), idx, ctx)
    : undefined;
  if (constantIndex !== undefined) movImm(idx, constantIndex, ctx);
  else if (idxReg !== undefined) movReg(idx, idxReg, ctx);
  else {
    // Keep the resolved buffer base live while lowering an expression index;
    // nested index arithmetic may reuse the base register as scratch storage.
    pushReg(reg, ctx);
    if (!evaluate(idx, table, ctx, arg)) {
      popReg(reg, ctx);
      return false;
    }
    popReg(reg, ctx);
  }
  loadElemIndexed(dest, reg, idx, size, signed, ctx);
  return true;
}

const INDEX_SCRATCH = [10, 11, 8] as const;

function indexScratch(dest: number, reserved?: number): number {
  for (const reg of INDEX_SCRATCH) if (reg !== dest && reg !== reserved) return reg;
  return 10;
}

export function elementIndexConstant(expression: ts.Expression, ctx: CompilerContext): number | undefined {
  switch (expression.kind) {
    case SyntaxKind.NumericLiteral: return numericIndexLiteral((expression as ts.NumericLiteral).text);
    case SyntaxKind.Identifier:
      return readNumericConstant(readIntern(identifierText(expression as ts.Identifier), ctx), ctx);
    case SyntaxKind.ParenthesizedExpression:
      return elementIndexConstant((expression as ts.ParenthesizedExpression).expression, ctx);
    case SyntaxKind.PrefixUnaryExpression: {
      const unary = expression as ts.PrefixUnaryExpression;
      const value = elementIndexConstant(unary.operand, ctx);
      if (value === undefined) return undefined;
      if (unary.operator === SyntaxKind.PlusToken) return value;
      if (unary.operator === SyntaxKind.MinusToken) return -value;
      if (unary.operator === SyntaxKind.TildeToken) return safeIndexNot(value);
      return undefined;
    }
    case SyntaxKind.BinaryExpression: {
      const binary = expression as ts.BinaryExpression;
      const left = elementIndexConstant(binary.left, ctx);
      const right = elementIndexConstant(binary.right, ctx);
      if (left === undefined || right === undefined) return undefined;
      switch (binary.operatorToken.kind) {
        case SyntaxKind.PlusToken: return safeIndexArithmetic(left, right, SyntaxKind.PlusToken);
        case SyntaxKind.MinusToken: return safeIndexArithmetic(left, right, SyntaxKind.MinusToken);
        case SyntaxKind.AsteriskToken: return safeIndexArithmetic(left, right, SyntaxKind.AsteriskToken);
        case SyntaxKind.SlashToken: return safeIndexDivision(left, right);
        case SyntaxKind.PercentToken: return right !== 0 && right !== -1 ? left % right : undefined;
        case SyntaxKind.AmpersandToken: return safeIndexBitwise(left, right, SyntaxKind.AmpersandToken);
        case SyntaxKind.BarToken: return safeIndexBitwise(left, right, SyntaxKind.BarToken);
        case SyntaxKind.CaretToken: return safeIndexBitwise(left, right, SyntaxKind.CaretToken);
        // Match JavaScript ToUint32 shift-count coercion explicitly.
        case SyntaxKind.LessThanLessThanToken: return left << (right & JS_SHIFT_COUNT_MASK);
        case SyntaxKind.GreaterThanGreaterThanToken: return left >> (right & JS_SHIFT_COUNT_MASK);
        case SyntaxKind.GreaterThanGreaterThanGreaterThanToken: return left >>> (right & JS_SHIFT_COUNT_MASK);
        default: return undefined;
      }
    }
    default: return undefined;
  }
}

function isSafeElementModuloDivisor(expression: ts.Expression, ctx: CompilerContext): boolean {
  const value = elementIndexConstant(expression, ctx);
  return value !== undefined && Number.isSafeInteger(value) && value !== 0 && value !== -1;
}

export function canLowerElementIndex(expression: ts.Expression | undefined, ctx: CompilerContext): boolean {
  if (!expression) return false;
  switch (expression.kind) {
    case SyntaxKind.NumericLiteral:
      return numericIndexLiteral((expression as ts.NumericLiteral).text) !== undefined;
    case SyntaxKind.Identifier: {
      const id = readIntern(identifierText(expression as ts.Identifier), ctx);
      const constant = readNumericConstant(id, ctx);
      if (constant !== undefined) return Number.isSafeInteger(constant);
      return id >= 0 && !ctx.floatVars[id] &&
        (readNameLocation(id, ctx) !== undefined || readNameId(id, ctx) !== undefined);
    }
    case SyntaxKind.ParenthesizedExpression:
      return canLowerElementIndex((expression as ts.ParenthesizedExpression).expression, ctx);
    case SyntaxKind.PrefixUnaryExpression: {
      const unary = expression as ts.PrefixUnaryExpression;
      return (unary.operator === SyntaxKind.PlusToken || unary.operator === SyntaxKind.MinusToken ||
        unary.operator === SyntaxKind.TildeToken) &&
        canLowerElementIndex(unary.operand, ctx);
    }
    case SyntaxKind.BinaryExpression: {
      const binary = expression as ts.BinaryExpression;
      const operator = binary.operatorToken.kind;
      const shiftOperator = operator === SyntaxKind.LessThanLessThanToken ||
        operator === SyntaxKind.GreaterThanGreaterThanToken ||
        operator === SyntaxKind.GreaterThanGreaterThanGreaterThanToken;
      return (operator === SyntaxKind.PlusToken || operator === SyntaxKind.MinusToken ||
        operator === SyntaxKind.AsteriskToken || operator === SyntaxKind.SlashToken || operator === SyntaxKind.PercentToken || operator === SyntaxKind.AmpersandToken ||
        operator === SyntaxKind.BarToken || operator === SyntaxKind.CaretToken ||
        shiftOperator && elementIndexConstant(binary, ctx) !== undefined) &&
        !(operator === SyntaxKind.SlashToken && elementIndexConstant(binary.right, ctx) === 0) &&
        !(operator === SyntaxKind.SlashToken && elementIndexConstant(binary.left, ctx) !== undefined &&
          elementIndexConstant(binary.right, ctx) !== undefined &&
          safeIndexDivision(elementIndexConstant(binary.left, ctx)!, elementIndexConstant(binary.right, ctx)!) === undefined) &&
        !(operator === SyntaxKind.PercentToken && !isSafeElementModuloDivisor(binary.right, ctx)) &&
        canLowerElementIndex(binary.left, ctx) && canLowerElementIndex(binary.right, ctx);
    }
    default:
      return false;
  }
}

export function lowerElementIndex(dest: number, expression: ts.Expression, ctx: CompilerContext, reserved?: number): void {
  switch (expression.kind) {
    case SyntaxKind.NumericLiteral:
      movImm(dest, numericIndexLiteral((expression as ts.NumericLiteral).text)!, ctx);
      return;
    case SyntaxKind.Identifier: {
      const id = readIntern(identifierText(expression as ts.Identifier), ctx);
      const constant = readNumericConstant(id, ctx);
      if (constant !== undefined) movImm(dest, constant, ctx);
      else {
        const location = readNameLocation(id, ctx);
        if (location) loadNameLocation(dest, location, ctx.functionFrame ?? undefined, ctx);
        else movReg(dest, readNameId(id, ctx)!, ctx);
      }
      return;
    }
    case SyntaxKind.ParenthesizedExpression:
      lowerElementIndex(dest, (expression as ts.ParenthesizedExpression).expression, ctx, reserved);
      return;
    case SyntaxKind.PrefixUnaryExpression: {
      const unary = expression as ts.PrefixUnaryExpression;
      lowerElementIndex(dest, unary.operand, ctx, reserved);
      if (unary.operator === SyntaxKind.MinusToken) neg(dest, ctx);
      else if (unary.operator === SyntaxKind.TildeToken) {
        const scratch = indexScratch(dest, reserved);
        movImm(scratch, -1, ctx);
        bitwiseReg(SyntaxKind.CaretToken, dest, scratch, ctx);
      }
      return;
    }
    case SyntaxKind.BinaryExpression: {
      const binary = expression as ts.BinaryExpression;
      lowerElementIndex(dest, binary.left, ctx, reserved);
      const scratch = indexScratch(dest, reserved);
      pushReg(dest, ctx);
      lowerElementIndex(scratch, binary.right, ctx, reserved);
      popReg(dest, ctx);
      if (binary.operatorToken.kind === SyntaxKind.PlusToken) addReg(dest, scratch, ctx);
      else if (binary.operatorToken.kind === SyntaxKind.MinusToken) subReg(dest, scratch, ctx);
      else if (binary.operatorToken.kind === SyntaxKind.AsteriskToken) imulReg(dest, scratch, ctx);
      else if (binary.operatorToken.kind === SyntaxKind.AmpersandToken) bitwiseReg(SyntaxKind.AmpersandToken, dest, scratch, ctx);
      else if (binary.operatorToken.kind === SyntaxKind.BarToken) bitwiseReg(SyntaxKind.BarToken, dest, scratch, ctx);
      else if (binary.operatorToken.kind === SyntaxKind.CaretToken) bitwiseReg(SyntaxKind.CaretToken, dest, scratch, ctx);
      else divMod(dest, dest, scratch, binary.operatorToken.kind === SyntaxKind.PercentToken, ctx);
      return;
    }
  }
}

export function expressionElementAccess(dest: number, expression: ts.ElementAccessExpression, ctx: CompilerContext): boolean {
  // Optional element access has nullish short-circuit semantics; the native
  // indexed-load path cannot represent that yet, so never lower it as a plain load.
  if (expression.questionDotToken) return false;

  const argumentIndex = bunArgIndex(expression);
  if (argumentIndex !== undefined) {
    bunArg(dest, argumentIndex, ctx);
    return true;
  }

  if (expression.expression.kind === SyntaxKind.Identifier) {
    const name = identifierText(expression.expression as ts.Identifier);
    const buffer = getBuffer(name, ctx);
    if (buffer !== -1 && canLowerElementIndex(expression.argumentExpression, ctx)) {
      const size = bufferSize(buffer, ctx);
      const signed = bufferSigned(buffer, ctx);
      const constantIndex = elementIndexConstant(expression.argumentExpression!, ctx);
      if (constantIndex !== undefined) {
        const displacement = elementDisplacement(constantIndex, size);
        if (displacement !== undefined) {
          const base = nameValueRegister(buffer, 8, ctx);
          if (base === undefined) return false;
          loadElem(dest, base, displacement, size, signed, ctx);
          return true;
        }
        // A native 64-bit constant may exceed the fixed-displacement encoding.
        // Keep its value and use the indexed addressing path below.
      }
      const base = nameValueRegister(buffer, 8, ctx);
      if (base === undefined) return false;
      const indexReg = 10 !== dest && 10 !== base ? 10 :
    11 !== dest && 11 !== base ? 11 : 8 !== dest && 8 !== base ? 8 : undefined;
      if (indexReg === undefined) return false;
      pushReg(base, ctx);
      lowerElementIndex(indexReg, expression.argumentExpression!, ctx, base);
      popReg(base, ctx);
      loadElemIndexed(dest, base, indexReg, size, signed, ctx);
      return true;
    }
  }

  const value = evalString(expression.expression, ctx);
  return value !== null && stringChar(dest, value, expression.argumentExpression, ctx);
}


/** Return the byte width used when storing through an indexed sequence expression. */
export function tableElementStoreWidth(table: AstTable, object: number): number {
  const typedWidth = typedArrayElementWidth(table, object);
  if (typedWidth !== undefined) return typedWidth < 0 ? -typedWidth : typedWidth;
  if (table.kinds[object] === SyntaxKind.PropertyAccessExpression) {
    const receiver = table.firstChildren[object];
    const property = receiver < 0 ? -1 : table.nextSiblings[receiver];
    if (property >= 0 && astTextEquals(table, property, "buffer") === true) return 1;
  }
  return 8;
}
