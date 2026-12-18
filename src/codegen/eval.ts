import type * as ts from "typescript";
import { SyntaxKind, syntaxKindName } from "../parser/syntax";
import { identifierText } from "../parser/identifier";
import type { CompilerContext } from "./context";
import { readIntern, readNumericConstant, writeIntern } from "../name";
import { readU32, writeU32 } from "./args";
import { addImm, addReg, cmpJccFalse, cmp, jccFalse, jmp, loadByte, loadByteIndexed, movImm, movFloatImm, movReg, movQXmmFromReg, ucomisd, loadElem, storeElem, storeElemImm, storeElemIndexed, pushReg, popReg, patchJump, subImm } from "./control-flow";

import { BIN_ADD, BIN_SUB, BIN_MUL, BIN_MOD, BIN_AND, BIN_OR, BIN_XOR, BIN_SHL, BIN_SHR, BIN_USHR, CMP_EQ, CMP_NE, CMP_GE, CMP_LT, binOpOf, compoundOpOf } from "./ops";
import { evalSourceString, allocBlob, evalString, stringAddr, PROP_UNDEFINED, PROP_NUMBER, getBufferById, allocArrayById, objectPropertySlot, objectPropertySlotById } from "./tables";
import { byteInstanceCapacity, allocBytesFromCStringById, allocDynamicBytesById, allocTypedArray, allocTypedArrayByIds, typedArrayConstruction, bytesTableCall } from "./bytes";
import { arrayBufferCapacity, arrayBufferConstruction, allocArrayBufferById } from "../api/ArrayBuffer";
import { dataViewSourceId, dataViewConstruction, allocDataViewByIds, dataViewTableCall } from "../api/DataView";
import { loadNameLocation } from "./local-storage";
import { addWarning, warnUnsupported } from "../diagnostic";
import { floatAssignment, floatExpressionStep, floatTableAssignment, floatTableStep, floatTableValue, floatValue, isFloatExpression, isFloatTableExpression } from "./arith";
import { objectAccess, objectAssignments, initializeObject, allocateObject, storeObjectProperty } from "./object";
import { initializeArray, arrayLiteralExpression, contextSequenceElementSize } from "./array";
import { objectLiteralExpression } from "./eval-object-expression";
import { materializeObjectLiteral } from "./object-literal";
import { AST_FLAG_CONST, AST_FLAG_EXPORTED, numericLiteralValue } from "../parser/ast";
import type { AstTable } from "../parser/ast";
import { astText, astLiteralText, astInternId, astNameId, astTextEquals } from "./ast-text";
import { variableDestination, assignmentDestination, commitVariableDestination, loadVariableDestination, nameValueRegister, storeNameValue, storeTableName, updateNameByOne } from "./eval-storage";
import { bunArgIndex, bunArg, sourceCall, sourceUserCall, callExpression, containsDivMod } from "./calls";
import { funcIndexInSourceById, functionReturnArrayInfo } from "./functions";
import { literalNullish, tableIsNull, tableTypeof, typeofExpression } from "./call-types";
import { stringLiteral, literalNumber, booleanLiteral } from "./eval-literals";
import {
  booleanValue, resolveCondition as resolveLegacyCondition,
  resolveTableCondition as resolveConditionAst, resolveOperand,
} from "./conditions";
import { applyExpressionOperation } from "./eval-expression-arithmetic";
import { applyBinaryOperation, applyBitwiseRegisterOperation, constantShiftAmount, float64ToInt32 } from "./eval-arithmetic";
import { safeIntegerCheck } from "./eval-safe-integer";
import { constantNumber } from "./eval-constants";
import { isIntegerExpression, isTypeScriptIntegerExpression, setIntegerVariable } from "./eval-integers";
import { literalNullishness, knownTruthiness, isStringValue, isBooleanConditionSupported } from "./eval-predicates";
import { argvIndex } from "./eval-strings";
import { isRuntimeStringExpression } from "./eval-runtime-strings";

import { mmapRegister } from "./syscall";
import { objectReturnLayout, objectValueLayout } from "./eval-object-layout";
import { updateObjectPropertyByOne, updateTableObjectPropertyByOne } from "./eval-update";
import { assignTableAssignment, applyTableCompound } from "./eval-assignment";
import { tablePropertyAccess, expressionPropertyAccess, tableObjectAccess } from "./eval-property-access";
import { tableElementAccess, expressionElementAccess, canLowerTableElementIndex } from "./eval-element-access";
import { assignElementExpression } from "./eval-element-assignment";
import { argvStringEquals } from "./eval-argv";
import { arrayLiteralElements } from "./eval-array";
import { loopStep } from "./eval-step";
import { unaryExpression } from "./eval-unary";
import { conditionalExpression } from "./eval-conditional";
import { typeofValue } from "./eval-typeof";
import { mapConstruction, mapTableCall } from "../api/Map";
import { setConstruction, setTableCall } from "../api/Set";
import { isTextEncoderEncodeCall, registerTextEncoderResult, textEncoderTableCall } from "../api/TextEncoder";

function resolveTableConditionCallback(
  expression: ts.Expression | AstTable, ctx: CompilerContext, index?: number,
): { left: { reg: number }; right: { reg: number } | { imm: number }; jcc: number } | undefined {
  if (index === undefined || index < 0) return undefined;
  return resolveConditionAst(expression as AstTable, index, ctx);
}

// Scratch registers used to materialise intermediate results. Variables live
// in r12+, so rax/r10/r11 are free for temporaries (r11 doubles as a nested
// right-hand-side slot, r10 holds a divisor for the implicit-division form).
export const R_RAX = 0;
const R_R10 = 10;
const EVAL_R_R11 = 11;

// Keep selfhost lowering independent of local arrow closures and Array.find
// callbacks. These helpers are ordinary source functions in the bootstrap graph.
function hasFloatIdentifier(table: AstTable, node: number, depth: number, ctx: CompilerContext): boolean {
  if (node < 0 || depth > 64) return false;
  if (table.kinds[node] === SyntaxKind.Identifier) {
    const id = astNameId(table, node, ctx);
    return id >= 0 && ctx.floatVars[id] === 1;
  }
  for (let child = table.firstChildren[node]; child !== -1; child = table.nextSiblings[child]) {
    if (hasFloatIdentifier(table, child, depth + 1, ctx)) return true;
  }
  return false;
}

function isSupportedNumericOperand(table: AstTable, operand: number, ctx: CompilerContext): boolean {
  return isIntegerExpression(table, operand, ctx) ||
    isFloatTableExpression(table, operand, ctx) ||
    tableTypeof(table, operand, ctx) === "boolean";
}

function isNumericOperandType(type: string | undefined): boolean {
  return type === "number" || type === "boolean";
}

function evaluateUnaryFloat(
  destination: number, sourceTable: AstTable, context: CompilerContext, childIndex: number,
): boolean {
  return floatTableValue(destination, sourceTable, childIndex, context, evalExpression);
}

function updateUnaryFloatName(
  sourceTable: AstTable, childIndex: number, increment: boolean, context: CompilerContext,
): boolean {
  const nameId = astNameId(sourceTable, childIndex, context);
  if (!floatTableStep(R_RAX, sourceTable, childIndex, increment, context, evalExpression))
    return false;
  storeTableName(sourceTable, childIndex, R_RAX, context);
  if (nameId >= 0) writeU32(context.stringVals, nameId, 0);
  return true;
}

function updateUnaryFloatExpression(
  sourceExpression: ts.Expression, increment: boolean, context: CompilerContext,
): boolean {
  if (sourceExpression.kind !== SyntaxKind.Identifier) return false;
  const nameId = readIntern(identifierText(sourceExpression as ts.Identifier), context);
  if (!floatExpressionStep(R_RAX, sourceExpression, increment, context, evalExpression, callExpression))
    return false;
  return storeNameValue(nameId, R_RAX, context);
}

function isUnaryIntegerTable(sourceTable: AstTable, childIndex: number, context: CompilerContext): boolean {
  if (isIntegerExpression(sourceTable, childIndex, context)) return true;
  if (sourceTable.kinds[childIndex] !== SyntaxKind.PropertyAccessExpression) return false;
  const receiver = sourceTable.firstChildren[childIndex];
  const property = receiver < 0 ? -1 : sourceTable.nextSiblings[receiver];
  if (receiver < 0 || property < 0) return false;
  const layout = objectValueLayout(sourceTable, receiver, context);
  const propertyId = astInternId(sourceTable, property, context);
  const slot = objectPropertySlotById(layout, propertyId, context);
  const value = slot < 0 ? undefined : context.objectPropValues[slot];
  return slot >= 0 && context.objectPropValueTypes[slot] === PROP_NUMBER &&
    typeof value === "number" && Number.isSafeInteger(value);
}

function applyFloatTableAssignment(
  dest: number, sourceTable: AstTable, left: number, right: number,
  operator: number, context: CompilerContext,
): boolean {
  return floatTableAssignment(dest, sourceTable, left, right, operator, context, evalExpression);
}

// Evaluate `expr` and leave its value in register `dest`.





function tableLogicalExpression(
  dest: number, table: AstTable, index: number, ctx: CompilerContext,
): boolean {
  const checkpoint = ctx.instructs.length;
  if (tableLogicalExpressionImpl(dest, table, index, ctx)) return true;
  ctx.instructs.length = checkpoint;
  return false;
}

function tableLogicalExpressionImpl(
  dest: number, table: AstTable, index: number, ctx: CompilerContext,
): boolean {
  const left = table.firstChildren[index];
  const right = left < 0 ? -1 : table.nextSiblings[left];
  if (left < 0 || right < 0) return false;
  const operator = table.operatorKinds[index];
  if (operator !== SyntaxKind.AmpersandAmpersandToken &&
      operator !== SyntaxKind.BarBarToken) return false;

  // Static literals have no side effects, so select their value arm directly.
  const known = knownTruthiness(table, left, ctx);
  if (known !== undefined) {
    const selected = operator === SyntaxKind.AmpersandAmpersandToken
      ? (known ? right : left)
      : (known ? left : right);
    return exprImpl(dest, table, ctx, selected);
  }

  // A double is truthy exactly when it is not equal to +0/-0. UCOMISD
  // also sets ZF for unordered NaN, which is correctly falsy in JavaScript.
  if (isFloatTableExpression(table, left, ctx)) {
    if (!exprImpl(dest, table, ctx, left)) return false;
    movQXmmFromReg(0, dest, ctx);
    ctx.instructs.push(0x0f, 0x57, 0xc9); // xorps xmm1, xmm1
    ucomisd(0, 1, ctx);
    if (operator === SyntaxKind.AmpersandAmpersandToken) {
      const shortCircuit = jccFalse(0x84, ctx); // JE: +0, -0, or NaN.
      if (!exprImpl(dest, table, ctx, right)) return false;
      patchJump(shortCircuit, ctx.instructs.length, ctx);
      return true;
    }
    const evaluateRight = jccFalse(0x84, ctx);
    const done = jmp(ctx);
    patchJump(evaluateRight, ctx.instructs.length, ctx);
    if (!exprImpl(dest, table, ctx, right)) return false;
    patchJump(done, ctx.instructs.length, ctx);
    return true;
  }


  // Nested logical expressions that contain a float but are not themselves
  // known float values still need a dedicated composed truthiness path.
  if (hasFloatIdentifier(table, left, 0, ctx)) return false;

  if (!exprImpl(dest, table, ctx, left)) return false;
  const stringValue = isStringValue(table, left, ctx);
  const scratch = dest === 10 ? 11 : 10;

  if (stringValue) {
    // Strings are C-string pointers: null pointers and empty strings are
    // falsy, while any non-empty string is truthy.
    cmp({ reg: dest }, { imm: 0 }, ctx);
    const nullPointer = jccFalse(cmpJccFalse(CMP_NE), ctx);
    loadByte(scratch, dest, 0, ctx);
    cmp({ reg: scratch }, { imm: 0 }, ctx);
    const emptyString = jccFalse(cmpJccFalse(CMP_NE), ctx);

    if (operator === SyntaxKind.AmpersandAmpersandToken) {
      if (!exprImpl(dest, table, ctx, right)) return false;
      const done = jmp(ctx);
      const shortCircuit = ctx.instructs.length;
      patchJump(nullPointer, shortCircuit, ctx);
      patchJump(emptyString, shortCircuit, ctx);
      patchJump(done, ctx.instructs.length, ctx);
      return true;
    }

    const done = jmp(ctx);
    const evaluateRight = ctx.instructs.length;
    patchJump(nullPointer, evaluateRight, ctx);
    patchJump(emptyString, evaluateRight, ctx);
    if (!exprImpl(dest, table, ctx, right)) return false;
    patchJump(done, ctx.instructs.length, ctx);
    return true;
  }

  // Non-string values (numbers, booleans, object/array pointers and nullish
  // zero) share the current native value ABI's zero/non-zero truthiness.
  cmp({ reg: dest }, { imm: 0 }, ctx);
  const shortCircuit = jccFalse(
    operator === SyntaxKind.AmpersandAmpersandToken ? cmpJccFalse(CMP_NE) : cmpJccFalse(CMP_EQ), ctx,
  );
  if (!exprImpl(dest, table, ctx, right)) return false;
  const done = jmp(ctx);
  patchJump(shortCircuit, ctx.instructs.length, ctx);
  patchJump(done, ctx.instructs.length, ctx);
  return true;
}

function tableNullishCoalesceExpression(
  dest: number, table: AstTable, index: number, ctx: CompilerContext,
): boolean {
  const checkpoint = ctx.instructs.length;
  if (tableNullishCoalesceExpressionImpl(dest, table, index, ctx)) return true;
  ctx.instructs.length = checkpoint;
  return false;
}

function tableNullishCoalesceExpressionImpl(
  dest: number, table: AstTable, index: number, ctx: CompilerContext,
): boolean {
  const left = table.firstChildren[index];
  const right = left < 0 ? -1 : table.nextSiblings[left];
  if (left < 0 || right < 0) return false;

  // Null and undefined are represented by zero in the current value ABI.
  if (table.kinds[left] === SyntaxKind.NullKeyword ||
      table.kinds[left] === SyntaxKind.VoidExpression ||
      table.kinds[left] === SyntaxKind.Identifier && astTextEquals(table, left, "undefined") === true)
    return exprImpl(dest, table, ctx, right);

  const staticString = evalSourceString(table, left, ctx);
  if (staticString !== undefined) {
    stringAddr(dest, staticString, ctx);
    return true;
  }

  const nullish = literalNullish(table, left, ctx);
  if (nullish === true) return exprImpl(dest, table, ctx, right);
  if (nullish === false || knownTruthiness(table, left, ctx) === true)
    return exprImpl(dest, table, ctx, left);

  // String, array, byte-buffer, and object parameters are pointer-valued
  // in the native ABI. Their zero value represents an absent argument; a
  // nonzero pointer remains non-null even when the referenced value is empty.
  let pointerValue = isStringValue(table, left, ctx);
  if (!pointerValue && table.kinds[left] === SyntaxKind.Identifier) {
    const id = astNameId(table, left, ctx);
    pointerValue = id >= 0 && (
      (ctx.arrayVars[id] ?? 0) !== 0 ||
      ctx.bufferSizes[id] !== undefined ||
      (ctx.objectLayouts[id] ?? -1) >= 0
    );
  }
  if (!pointerValue) return false;
  if (!exprImpl(dest, table, ctx, left)) return false;
  cmp({ reg: dest }, { imm: 0 }, ctx);
  const fallback = jccFalse(cmpJccFalse(CMP_NE), ctx);
  const done = jmp(ctx);
  patchJump(fallback, ctx.instructs.length, ctx);
  if (!exprImpl(dest, table, ctx, right)) return false;
  patchJump(done, ctx.instructs.length, ctx);
  return true;
}

function exprImpl(dest: number, expr: ts.Expression | AstTable, ctx: CompilerContext, index = -1): boolean {
  const table = index >= 0 ? expr as AstTable : undefined;
  const kind = table ? table.kinds[index] : (expr as ts.Expression).kind;
  switch (kind) {
    case SyntaxKind.TypeOfExpression:
      return typeofValue(dest, expr, ctx, index);
    case SyntaxKind.DeleteExpression:
      return deleteExpression(dest, expr, ctx, index);
    case SyntaxKind.StringLiteral:
    case SyntaxKind.NoSubstitutionTemplateLiteral:
      return stringLiteral(dest, expr, ctx, index);
    case SyntaxKind.NumericLiteral:
      return literalNumber(dest, expr, ctx, index);

    case SyntaxKind.TrueKeyword:
    case SyntaxKind.FalseKeyword:
      return booleanLiteral(dest, expr, ctx, index);

    case SyntaxKind.NullKeyword:
      movImm(dest, 0, ctx);
      return true;

    case SyntaxKind.ArrayLiteralExpression:
      return arrayLiteralExpression(dest, expr, ctx, index, evalExpression);

    case SyntaxKind.TemplateExpression: {
      if (!table) return false;
      const value = constantTemplateString(table, index, ctx);
      if (value !== undefined) {
        stringAddr(dest, value, ctx);
        return true;
      }
      return templateExpression(dest, table, index, ctx);
    }

    case SyntaxKind.ObjectLiteralExpression:
      return objectLiteralExpression(dest, expr, ctx, index, evalExpression);

    case SyntaxKind.ParenthesizedExpression:
    case SyntaxKind.AsExpression:
    case SyntaxKind.NonNullExpression:
    case SyntaxKind.SatisfiesExpression:
      return table
        ? table.firstChildren[index] >= 0 && exprImpl(dest, table, ctx, table.firstChildren[index])
        : evalExpression(dest, (expr as ts.ParenthesizedExpression | ts.AsExpression | ts.NonNullExpression | ts.SatisfiesExpression).expression, ctx);

    case SyntaxKind.PrefixUnaryExpression:
    case SyntaxKind.PostfixUnaryExpression:
      return unaryExpression(dest, expr, ctx, index, {
        evaluate: evalExpression,
        isFloat: isFloatExpression,
        isFloatTable: isFloatTableExpression,
        evaluateFloat: evaluateUnaryFloat,
        updateFloatName: updateUnaryFloatName,
        updateFloatExpression: updateUnaryFloatExpression,
        isIntegerTable: isUnaryIntegerTable,
        updateName: updateNameByOne,
        updateProperty: updateObjectPropertyByOne,
        updateTableProperty: updateTableObjectPropertyByOne,
      });

    case SyntaxKind.BinaryExpression: {
      if (table) {
        const left = table.firstChildren[index];
        const right = table.nextSiblings[left];
        const operator = table.operatorKinds[index];
        if (operator === SyntaxKind.EqualsEqualsEqualsToken ||
            operator === SyntaxKind.EqualsEqualsToken) {
          const leftArgv = argvIndex(table, left);
          const rightArgv = argvIndex(table, right);
          if (leftArgv !== undefined && table.kinds[right] === SyntaxKind.StringLiteral)
            return argvStringEquals(dest, table, leftArgv, right, ctx);
          if (rightArgv !== undefined && table.kinds[left] === SyntaxKind.StringLiteral)
            return argvStringEquals(dest, table, rightArgv, left, ctx);
        }
        if (operator === SyntaxKind.AmpersandAmpersandToken ||
            operator === SyntaxKind.BarBarToken)
          return tableLogicalExpression(dest, table, index, ctx);
        if (operator === SyntaxKind.EqualsEqualsToken ||
            operator === SyntaxKind.EqualsEqualsEqualsToken ||
            operator === SyntaxKind.ExclamationEqualsToken ||
            operator === SyntaxKind.ExclamationEqualsEqualsToken ||
            operator === SyntaxKind.LessThanToken ||
            operator === SyntaxKind.LessThanEqualsToken ||
            operator === SyntaxKind.GreaterThanToken ||
            operator === SyntaxKind.GreaterThanEqualsToken ||
            operator === SyntaxKind.InKeyword) {
          if (!isBooleanConditionSupported(table, index, ctx)) return false;
          const condition = resolveConditionAst(table, index, ctx);
          if (!condition) return false;
          cmp(condition.left, condition.right, ctx);
          const otherwise = jccFalse(condition.jcc, ctx);
          movImm(dest, 1, ctx);
          const done = jmp(ctx);
          patchJump(otherwise, ctx.instructs.length, ctx);
          movImm(dest, 0, ctx);
          patchJump(done, ctx.instructs.length, ctx);
          return true;
        }
        if (operator !== SyntaxKind.QuestionQuestionToken) {
          const op = binOpOf(operator);
          if (op === undefined) return false;
          if (operator === SyntaxKind.PlusToken) {
            const leftString = isStringValue(table, left, ctx);
            const rightString = isStringValue(table, right, ctx);
            if (leftString || rightString) {
              if (!leftString || !rightString) return false;
              let modulePathSuffix = false;
              let leftExpression = left;
              while (table.kinds[leftExpression] === SyntaxKind.ParenthesizedExpression ||
                  table.kinds[leftExpression] === SyntaxKind.AsExpression ||
                  table.kinds[leftExpression] === SyntaxKind.NonNullExpression)
                leftExpression = table.firstChildren[leftExpression];
              const callee = table.kinds[leftExpression] === SyntaxKind.CallExpression
                ? table.firstChildren[leftExpression] : -1;
              if (callee >= 0 && table.kinds[callee] === SyntaxKind.PropertyAccessExpression) {
                const receiver = table.firstChildren[callee];
                const property = receiver >= 0 ? table.nextSiblings[receiver] : -1;
                const suffix = table.kinds[right] === SyntaxKind.StringLiteral
                  ? astLiteralText(table, right) : "";
                if (property >= 0 && astTextEquals(table, property, "slice") &&
                    (suffix === ".ts" || suffix === ".tsx")) modulePathSuffix = true;
              }
              if (!ctx.deferPluginErrors && !modulePathSuffix) return false;
              return concatenateStrings(dest, table, left, right, ctx);
            }
          }
          const shiftOperator = operator === SyntaxKind.LessThanLessThanToken ||
            operator === SyntaxKind.GreaterThanGreaterThanToken ||
            operator === SyntaxKind.GreaterThanGreaterThanGreaterThanToken;
          if (!isSupportedNumericOperand(table, left, ctx) ||
              !isSupportedNumericOperand(table, right, ctx) &&
                !(shiftOperator && constantShiftAmount(table, right, ctx) !== undefined))
            return false;
          if (operator === SyntaxKind.PlusToken || operator === SyntaxKind.MinusToken ||
              operator === SyntaxKind.AsteriskToken || operator === SyntaxKind.SlashToken) {
            const usesFloat = operator === SyntaxKind.SlashToken ||
              isFloatTableExpression(table, left, ctx) ||
              isFloatTableExpression(table, right, ctx);
            if (usesFloat) {
              if (tableTypeof(table, index, ctx) !== "number") return false;
              const leftType = tableTypeof(table, left, ctx);
              const rightType = tableTypeof(table, right, ctx);
              // Runtime strings, BigInts, objects and unknown values need
              // explicit JS ToNumber/BigInt semantics; converting their raw
              // machine representation with CVTSI2SD would be incorrect.
              if (!isNumericOperandType(leftType) || !isNumericOperandType(rightType)) return false;
              return floatTableValue(dest, table, index, ctx, evalExpression);
            }
          } else if (
            !(operator === SyntaxKind.AmpersandToken ||
              operator === SyntaxKind.BarToken ||
              operator === SyntaxKind.CaretToken) &&
            (isFloatTableExpression(table, left, ctx) ||
              (isFloatTableExpression(table, right, ctx) &&
               !(shiftOperator && constantShiftAmount(table, right, ctx) !== undefined)))
          ) {
            // Float modulo and exponentiation need exact operator-specific
            // semantics. Bitwise operators use the explicit ToInt32 path below.
            return false;
          }
          const bitwiseOperator = operator === SyntaxKind.AmpersandToken ||
            operator === SyntaxKind.BarToken || operator === SyntaxKind.CaretToken;
          if (bitwiseOperator) {
            if (isFloatTableExpression(table, left, ctx)) {
              if (!floatTableValue(dest, table, left, ctx, evalExpression) ||
                  !float64ToInt32(dest, dest, ctx)) return false;
            } else if (!exprImpl(dest, table, ctx, left)) {
              return false;
            }

            if (isFloatTableExpression(table, right, ctx)) {
              const scratch = dest === R_R10 ? EVAL_R_R11 : R_R10;
              pushReg(dest, ctx);
              if (!floatTableValue(scratch, table, right, ctx, evalExpression) ||
                  !float64ToInt32(scratch, scratch, ctx)) {
                popReg(dest, ctx);
                return false;
              }
              popReg(dest, ctx);
              return applyBitwiseRegisterOperation(dest, op, scratch, ctx);
            }
            return applyBinaryOperation(dest, op, table, right, ctx, evalExpression);
          }
          if (!exprImpl(dest, table, ctx, left)) return false;
          return applyBinaryOperation(dest, op, table, right, ctx, evalExpression);
        }
        return tableNullishCoalesceExpression(dest, table, index, ctx);
      }
      const be = expr as ts.BinaryExpression;
      if (isFloatExpression(be, ctx)) {
        if (!floatValue(be, ctx, evalExpression, callExpression)) return false;
        if (dest !== R_RAX) movReg(dest, R_RAX, ctx);
        return true;
      }
      if (be.operatorToken.kind === SyntaxKind.QuestionQuestionToken) {
        const leftNullish = literalNullishness(be.left);
        if (leftNullish === true) return evalExpression(dest, be.right, ctx);
        if (leftNullish === false) return evalExpression(dest, be.left, ctx);
        if (!evalExpression(dest, be.left, ctx)) return false;
        cmp({ reg: dest }, { imm: 0 }, ctx);
        const useFallback = jccFalse(cmpJccFalse(CMP_NE), ctx);
        const done = jmp(ctx);
        patchJump(useFallback, ctx.instructs.length, ctx);
        if (!evalExpression(dest, be.right, ctx)) return false;
        patchJump(done, ctx.instructs.length, ctx);
        return true;
      }
      const op = binOpOf(be.operatorToken.kind);
      if (op === undefined) return false;
      if (!evalExpression(dest, be.left, ctx)) return false;
      return applyExpressionOperation(dest, op, be.right, ctx, { evaluate: evalExpression, resolveOperand, containsDivMod });
    }

    case SyntaxKind.ConditionalExpression:
      return conditionalExpression(dest, expr, ctx, index, {
        evaluate: evalExpression,
        resolveCondition: resolveTableConditionCallback,
      });

    case SyntaxKind.CallExpression: {
      if (table) {
        if (argvPathWithoutLastThree(dest, table, index, ctx)) return true;
        const dataViewCall = dataViewTableCall(dest, table, index, ctx, evalExpression);
        if (dataViewCall !== undefined) return dataViewCall;
        const textEncoderCall = textEncoderTableCall(dest, table, index, ctx, evalExpression);
        if (textEncoderCall !== undefined) return textEncoderCall;
        const byteCall = bytesTableCall(dest, table, index, ctx, evalExpression);
        if (byteCall !== undefined) return byteCall;
        const mapCall = mapTableCall(dest, table, index, ctx, exprImpl);
        if (mapCall !== undefined) return mapCall;
        const setCall = setTableCall(dest, table, index, ctx, exprImpl);
        if (setCall !== undefined) return setCall;
        return safeIntegerCheck(dest, table, index, ctx, evalExpression, isIntegerExpression) ||
          sourceUserCall(dest, table, index, ctx, exprImpl) ||
          sourceCall(dest, table, index, ctx, false, exprImpl);
      }
      const result = callExpression(expr as ts.CallExpression, ctx, evalExpression);
      if (result === undefined) return false;
      if (result !== dest) movReg(dest, result, ctx);
      return true;
    }

    case SyntaxKind.NewExpression:
      return arrayBufferConstruction(dest, expr, ctx, index) ||
        dataViewConstruction(dest, expr, ctx, index) ||
        mapConstruction(dest, expr, ctx, index) ||
        setConstruction(dest, expr, ctx, index) ||
        typedArrayConstruction(dest, expr, ctx, index);

    case SyntaxKind.Identifier: {
      const name = table ? undefined : identifierText(expr as ts.Identifier);
      const nameId = table ? astNameId(table, index, ctx) : readIntern(name!, ctx);
      if (table ? astTextEquals(table, index, "undefined") : name === "undefined") {
        movImm(dest, 0, ctx);
        return true;
      }
      const value = nameValueRegister(nameId, dest, ctx);
      if (value === undefined) return false;
      if (value !== dest) movReg(dest, value, ctx);
      return true;
    }

    case SyntaxKind.PropertyAccessExpression:
      return table
        ? tablePropertyAccess(dest, table, index, ctx, evalExpression)
        : expressionPropertyAccess(dest, expr as ts.PropertyAccessExpression, ctx);

    case SyntaxKind.ElementAccessExpression: {
      if (table) return tableElementAccess(dest, table, index, ctx, evalExpression);
      return expressionElementAccess(dest, expr as ts.ElementAccessExpression, ctx);
    }
  }
  return false;
}

export function expr(dest: number, expr: ts.Expression | AstTable, ctx: CompilerContext, index = -1): boolean {
  const supported = exprImpl(dest, expr, ctx, index);
  if (!supported) {
    if (index >= 0) addWarning(ctx, `expression ${syntaxKindName((expr as AstTable).kinds[index])} at byte ${(expr as AstTable).starts[index]} cannot be lowered`);
    else warnUnsupported(expr as ts.Expression, "expression form is not implemented or cannot be lowered", ctx);
  }
  return supported;
}

const evalExpression = expr;

function argvPathWithoutLastThree(
  dest: number, table: AstTable, callIndex: number, ctx: CompilerContext,
): boolean {
  const callee = table.firstChildren[callIndex];
  if (callee < 0 || table.kinds[callee] !== SyntaxKind.PropertyAccessExpression) return false;
  const receiver = table.firstChildren[callee];
  if (receiver < 0) return false;
  const property = table.nextSiblings[receiver];
  if (property < 0 || !astTextEquals(table, property, "slice")) return false;

  const argv = argvIndex(table, receiver);
  if (argv === undefined) return false;
  const firstArgument = table.nextSiblings[callee];
  if (firstArgument < 0 || table.kinds[firstArgument] !== SyntaxKind.NumericLiteral) return false;
  if (numericLiteralValue(table, firstArgument) !== 0) return false;
  const secondArgument = table.nextSiblings[firstArgument];
  if (secondArgument < 0 || table.nextSiblings[secondArgument] !== -1) return false;
  if (table.kinds[secondArgument] !== SyntaxKind.PrefixUnaryExpression) return false;
  if (table.operatorKinds[secondArgument] !== SyntaxKind.MinusToken) return false;
  const amount = table.firstChildren[secondArgument];
  if (amount < 0 || table.kinds[amount] !== SyntaxKind.NumericLiteral) return false;
  if (numericLiteralValue(table, amount) !== 3) return false;

  bunArg(8, argv, ctx);
  movImm(10, 0, ctx);
  const scan = ctx.instructs.length;
  loadByteIndexed(11, 8, 10, ctx);
  cmp({ reg: 11 }, { imm: 0 }, ctx);
  const scanDone = jccFalse(cmpJccFalse(CMP_NE), ctx);
  addImm(10, 1, ctx);
  patchJump(jmp(ctx), scan, ctx);
  patchJump(scanDone, ctx.instructs.length, ctx);

  cmp({ reg: 10 }, { imm: 3 }, ctx);
  const tooShort = jccFalse(cmpJccFalse(CMP_GE), ctx);
  subImm(10, 3, ctx);
  const havePrefixLength = jmp(ctx);
  patchJump(tooShort, ctx.instructs.length, ctx);
  movImm(10, 0, ctx);
  patchJump(havePrefixLength, ctx.instructs.length, ctx);

  pushReg(8, ctx);
  pushReg(10, ctx);
  movReg(2, 10, ctx);
  addImm(2, 4, ctx);
  mmapRegister(2, 9, ctx);
  popReg(10, ctx);
  popReg(8, ctx);

  movImm(11, 0, ctx);
  const copy = ctx.instructs.length;
  cmp({ reg: 11 }, { reg: 10 }, ctx);
  const copyDone = jccFalse(cmpJccFalse(CMP_LT), ctx);
  loadByteIndexed(1, 8, 11, ctx);
  storeElemIndexed(9, 11, 1, 1, ctx);
  addImm(11, 1, ctx);
  patchJump(jmp(ctx), copy, ctx);
  patchJump(copyDone, ctx.instructs.length, ctx);
  movImm(1, 0, ctx);
  storeElemIndexed(9, 10, 1, 1, ctx);
  movReg(dest, 9, ctx);
  return true;
}

function concatenateStrings(
  dest: number, table: AstTable, left: number, right: number, ctx: CompilerContext,
): boolean {
  // Evaluate and preserve both C-string pointers across nested expression lowering.
  if (!evalExpression(8, table, ctx, left)) return false;
  pushReg(8, ctx);
  if (!evalExpression(9, table, ctx, right)) {
    popReg(8, ctx);
    return false;
  }
  popReg(8, ctx);
  return concatenateRuntimeStrings(dest, ctx);
}

function concatenateRuntimeStrings(dest: number, ctx: CompilerContext): boolean {
  // Calculate the byte lengths. The pointer registers remain live throughout.
  movImm(10, 0, ctx);
  const leftLoop = ctx.instructs.length;
  loadByteIndexed(11, 8, 10, ctx);
  cmp({ reg: 11 }, { imm: 0 }, ctx);
  const leftDone = jccFalse(cmpJccFalse(CMP_NE), ctx);
  addImm(10, 1, ctx);
  const leftRepeat = jmp(ctx);
  patchJump(leftRepeat, leftLoop, ctx);
  patchJump(leftDone, ctx.instructs.length, ctx);
  movReg(2, 10, ctx);

  movImm(11, 0, ctx);
  const rightLoop = ctx.instructs.length;
  loadByteIndexed(1, 9, 11, ctx);
  cmp({ reg: 1 }, { imm: 0 }, ctx);
  const rightDone = jccFalse(cmpJccFalse(CMP_NE), ctx);
  addImm(11, 1, ctx);
  const rightRepeat = jmp(ctx);
  patchJump(rightRepeat, rightLoop, ctx);
  patchJump(rightDone, ctx.instructs.length, ctx);
  addReg(2, 11, ctx);
  addImm(2, 1, ctx);

  // Preserve source pointers and lengths while mmap clobbers syscall scratch.
  pushReg(8, ctx);
  pushReg(9, ctx);
  pushReg(10, ctx);
  pushReg(11, ctx);
  mmapRegister(2, 0, ctx);
  popReg(11, ctx);
  popReg(10, ctx);
  popReg(9, ctx);
  popReg(8, ctx);

  // Copy the left bytes. R10 currently contains its original length.
  movImm(10, 0, ctx);
  const copyLeft = ctx.instructs.length;
  loadByteIndexed(1, 8, 10, ctx);
  cmp({ reg: 1 }, { imm: 0 }, ctx);
  const copyLeftDone = jccFalse(cmpJccFalse(CMP_NE), ctx);
  storeElemIndexed(0, 10, 1, 1, ctx);
  addImm(10, 1, ctx);
  const repeatCopyLeft = jmp(ctx);
  patchJump(repeatCopyLeft, copyLeft, ctx);
  patchJump(copyLeftDone, ctx.instructs.length, ctx);
  movReg(2, 10, ctx);

  // Copy the right bytes immediately after the left string.
  movImm(11, 0, ctx);
  const copyRight = ctx.instructs.length;
  loadByteIndexed(1, 9, 11, ctx);
  cmp({ reg: 1 }, { imm: 0 }, ctx);
  const copyRightDone = jccFalse(cmpJccFalse(CMP_NE), ctx);
  movReg(10, 2, ctx);
  addReg(10, 11, ctx);
  storeElemIndexed(0, 10, 1, 1, ctx);
  addImm(11, 1, ctx);
  const repeatCopyRight = jmp(ctx);
  patchJump(repeatCopyRight, copyRight, ctx);
  patchJump(copyRightDone, ctx.instructs.length, ctx);

  // Terminate the new string and return its mmap pointer in dest.
  movReg(10, 2, ctx);
  addReg(10, 11, ctx);
  movImm(1, 0, ctx);
  storeElemIndexed(0, 10, 1, 1, ctx);
  if (dest !== 0) movReg(dest, 0, ctx);
  return true;
}

function numericTemplateConstant(
  table: AstTable, index: number, ctx: CompilerContext, depth = 0,
): boolean {
  if (index < 0 || depth > 64) return false;
  const kind = table.kinds[index];
  if (kind === SyntaxKind.NumericLiteral) return true;
  if (kind === SyntaxKind.Identifier) {
    return astTextEquals(table, index, "NaN") ||
      astTextEquals(table, index, "Infinity") ||
      readNumericConstant(astNameId(table, index, ctx), ctx) !== undefined;
  }
  if (kind === SyntaxKind.ParenthesizedExpression)
    return numericTemplateConstant(table, table.firstChildren[index], ctx, depth + 1);
  if (kind === SyntaxKind.PrefixUnaryExpression) {
    const operator = table.operatorKinds[index];
    return (operator === SyntaxKind.PlusToken || operator === SyntaxKind.MinusToken) &&
      numericTemplateConstant(table, table.firstChildren[index], ctx, depth + 1);
  }
  if (kind === SyntaxKind.BinaryExpression) {
    const left = table.firstChildren[index];
    const right = left < 0 ? -1 : table.nextSiblings[left];
    const operator = table.operatorKinds[index];
    return [SyntaxKind.PlusToken, SyntaxKind.MinusToken, SyntaxKind.AsteriskToken,
      SyntaxKind.SlashToken, SyntaxKind.PercentToken, SyntaxKind.AsteriskAsteriskToken,
      SyntaxKind.BarToken, SyntaxKind.AmpersandToken, SyntaxKind.CaretToken,
      SyntaxKind.LessThanLessThanToken, SyntaxKind.GreaterThanGreaterThanToken,
      SyntaxKind.GreaterThanGreaterThanGreaterThanToken].includes(operator) &&
      numericTemplateConstant(table, left, ctx, depth + 1) &&
      numericTemplateConstant(table, right, ctx, depth + 1);
  }
  return false;
}

function constantTemplateString(
  table: AstTable, index: number, ctx: CompilerContext, depth = 0,
): string | undefined {
  if (index < 0 || depth > 64) return undefined;
  const string = evalSourceString(table, index, ctx);
  if (string !== undefined) return string;

  let node = index;
  while (node >= 0 && table.kinds[node] === SyntaxKind.ParenthesizedExpression)
    node = table.firstChildren[node];
  if (node < 0) return undefined;

  const kind = table.kinds[node];
  if (kind === SyntaxKind.TrueKeyword) return "true";
  if (kind === SyntaxKind.FalseKeyword) return "false";
  if (kind === SyntaxKind.NullKeyword) return "null";
  if (kind === SyntaxKind.Identifier && astTextEquals(table, node, "undefined") === true)
    return "undefined";

  if (kind === SyntaxKind.TemplateExpression) {
    const head = table.firstChildren[node];
    if (head < 0 || table.kinds[head] !== SyntaxKind.TemplateHead) return undefined;
    let result = astLiteralText(table, head);
    for (let span = table.nextSiblings[head]; span !== -1; span = table.nextSiblings[span]) {
      if (table.kinds[span] !== SyntaxKind.TemplateSpan) return undefined;
      const expression = table.firstChildren[span];
      const tail = expression < 0 ? -1 : table.nextSiblings[expression];
      if (expression < 0 || tail < 0) return undefined;
      const value = constantTemplateString(table, expression, ctx, depth + 1);
      const tailKind = table.kinds[tail];
      if (value === undefined || tailKind !== SyntaxKind.TemplateTail &&
          tailKind !== SyntaxKind.TemplateMiddle) return undefined;
      result += value + astLiteralText(table, tail);
    }
    return result;
  }

  if (!numericTemplateConstant(table, node, ctx)) return undefined;
  const value = constantNumber(table, node, ctx);
  return value === undefined ? undefined : String(value);
}

function templateStringSupported(
  table: AstTable, index: number, ctx: CompilerContext, depth = 0,
): boolean {
  if (index < 0 || depth > 64) return false;
  let node = index;
  while (table.kinds[node] === SyntaxKind.ParenthesizedExpression)
    node = table.firstChildren[node];

  // Constant string expressions need no runtime interpolation support.
  if (constantTemplateString(table, node, ctx) !== undefined) return true;
  if (table.kinds[node] !== SyntaxKind.TemplateExpression)
    return isStringValue(table, node, ctx);

  const head = table.firstChildren[node];
  if (head < 0 || table.kinds[head] !== SyntaxKind.TemplateHead) return false;
  for (let span = table.nextSiblings[head]; span !== -1; span = table.nextSiblings[span]) {
    if (table.kinds[span] !== SyntaxKind.TemplateSpan) return false;
    const expression = table.firstChildren[span];
    const tail = expression < 0 ? -1 : table.nextSiblings[expression];
    if (expression < 0 || tail < 0 ||
        table.kinds[tail] !== SyntaxKind.TemplateMiddle &&
        table.kinds[tail] !== SyntaxKind.TemplateTail)
      return false;
    if (!templateStringSupported(table, expression, ctx, depth + 1)) return false;
  }
  return true;
}

function templateExpression(
  dest: number, table: AstTable, index: number, ctx: CompilerContext,
): boolean {
  if (!templateStringSupported(table, index, ctx)) return false;
  const head = table.firstChildren[index];
  if (head < 0 || table.kinds[head] !== SyntaxKind.TemplateHead) return false;

  // Start with the static head, then append each string interpolation and
  // its following literal segment. Unsupported coercions are rejected before
  // emitting instructions by templateStringSupported().
  stringAddr(0, astLiteralText(table, head), ctx);
  for (let span = table.nextSiblings[head]; span !== -1; span = table.nextSiblings[span]) {
    const expression = table.firstChildren[span];
    const tail = table.nextSiblings[expression];
    const constant = constantTemplateString(table, expression, ctx);

    pushReg(0, ctx);
    if (constant !== undefined) stringAddr(9, constant, ctx);
    else {
      if (!evalExpression(9, table, ctx, expression)) {
        popReg(0, ctx);
        return false;
      }
      // Runtime strings use a null pointer for undefined argv values. Convert
      // it before scanning bytes so a missing argument cannot dereference 0.
      cmp({ reg: 9 }, { imm: 0 }, ctx);
      const missing = jccFalse(cmpJccFalse(CMP_NE), ctx);
      const present = jmp(ctx);
      patchJump(missing, ctx.instructs.length, ctx);
      stringAddr(9, "undefined", ctx);
      patchJump(present, ctx.instructs.length, ctx);
    }
    popReg(8, ctx);
    if (!concatenateRuntimeStrings(0, ctx)) return false;

    const tailKind = table.kinds[tail];
    if (tailKind !== SyntaxKind.TemplateTail && tailKind !== SyntaxKind.TemplateMiddle) return false;
    pushReg(0, ctx);
    stringAddr(9, astLiteralText(table, tail), ctx);
    popReg(8, ctx);
    if (!concatenateRuntimeStrings(0, ctx)) return false;
  }

  if (dest !== 0) movReg(dest, 0, ctx);
  return true;
}
function clearDeletedProperty(
  dest: number, base: number, offset: number, slot: number, ctx: CompilerContext,
): boolean {
  if (!Number.isSafeInteger(offset) || offset < -0x80000000 || offset > 0x7fffffff ||
      !Number.isSafeInteger(slot) || slot < 0 || slot >= ctx.objectPropValueTypes.length)
    return false;
  // Object literal properties are configurable. The native object layout is
  // fixed, so represent a deleted own property as undefined in its existing
  // slot rather than shifting every following property.
  storeElemImm(base, offset, 0, 8, ctx);
  ctx.objectPropValues[slot] = undefined;
  ctx.objectPropValueTypes[slot] = PROP_UNDEFINED;
  ctx.objectPropObjectIds[slot] = -1;
  movImm(dest, 1, ctx);
  return true;
}

function deleteExpression(
  dest: number, expression: ts.Expression | AstTable, ctx: CompilerContext, index: number,
): boolean {
  if (index >= 0) {
    const table = expression as AstTable;
    const operand = table.firstChildren[index];
    if (operand < 0) return false;
    if (table.kinds[operand] === SyntaxKind.PropertyAccessExpression) {
      const access = tableObjectAccess(table, operand, ctx, evalExpression);
      if (!access || access.slot < 0) return false;
      return clearDeletedProperty(dest, access.base, access.offset, access.slot, ctx);
    }
    if (table.kinds[operand] === SyntaxKind.ElementAccessExpression) {
      const object = table.firstChildren[operand];
      const argument = object < 0 ? -1 : table.nextSiblings[object];
      if (object < 0 || argument < 0) return false;
      if (table.kinds[object] === SyntaxKind.Identifier) {
        const property = evalSourceString(table, argument, ctx);
        if (property !== undefined) {
          const objectId = astNameId(table, object, ctx);
          const layout = objectId < 0 ? -1 : (ctx.objectLayouts[objectId] ?? -1);
          const slot = layout < 0 ? -1 : objectPropertySlot(layout, property, ctx);
          if (slot < 0) return false;
          const base = nameValueRegister(objectId, dest === 8 ? 9 : 8, ctx);
          if (base === undefined || base === dest) return false;
          const offset = (slot - ctx.objectPropStarts[layout]) * 8;
          return clearDeletedProperty(dest, base, offset, slot, ctx);
        }
      }
      if (table.kinds[object] !== SyntaxKind.Identifier) return false;
      const buffer = getBufferById(astNameId(table, object, ctx), ctx);
      const length = buffer < 0 ? undefined : ctx.bufferLengths[buffer];
      const elementIndex = constantNumber(table, argument, ctx);
      if (buffer < 0 || ctx.arrayVars[buffer] !== 1 ||
          typeof length !== "number" || !Number.isSafeInteger(length) || length < 0)
        return false;
      const base = nameValueRegister(buffer, dest === 8 ? 9 : 8, ctx);
      if (base === undefined || base === dest) return false;
      if (elementIndex !== undefined) {
        // Non-integer, negative, and out-of-range numeric keys are not array
        // indexes. They cannot address the fixed backing store.
        if (Number.isSafeInteger(elementIndex) && elementIndex >= 0 && elementIndex < length) {
          const displacement = elementIndex * 8;
          if (!Number.isSafeInteger(displacement) || displacement > 0x7fffffff)
            return false;
          storeElemImm(base, displacement, 0, 8, ctx);
        }
        movImm(dest, 1, ctx);
        return true;
      }
      if (!canLowerTableElementIndex(table, argument, ctx)) return false;
      const indexRegisters = [10, 11, 8, 9, 0];
      let indexReg: number | undefined;
      for (let candidate = 0; candidate < indexRegisters.length; candidate++) {
        const register = indexRegisters[candidate];
        if (register !== dest && register !== base) {
          indexReg = register;
          break;
        }
      }
      const lengthRegisters = [11, 10, 9, 8, 0];
      let lengthReg: number | undefined;
      for (let candidate = 0; candidate < lengthRegisters.length; candidate++) {
        const register = lengthRegisters[candidate];
        if (register !== dest && register !== base && register !== indexReg) {
          lengthReg = register;
          break;
        }
      }
      if (indexReg === undefined || lengthReg === undefined) return false;
      // Preserve the receiver while evaluating a computed index: index
      // arithmetic is allowed to use the normal scratch registers.
      pushReg(base, ctx);
      if (!expr(indexReg, table, ctx, argument)) {
        popReg(base, ctx);
        return false;
      }
      popReg(base, ctx);
      cmp({ reg: indexReg }, { imm: 0 }, ctx);
      const negative = jccFalse(cmpJccFalse(CMP_GE), ctx);
      loadElem(lengthReg, base, -16, 8, false, ctx);
      cmp({ reg: indexReg }, { reg: lengthReg }, ctx);
      const outside = jccFalse(cmpJccFalse(CMP_LT), ctx);
      movImm(dest, 0, ctx);
      storeElemIndexed(base, indexReg, dest, 8, ctx);
      const done = jmp(ctx);
      patchJump(negative, ctx.instructs.length, ctx);
      patchJump(outside, ctx.instructs.length, ctx);
      // Deleting an array index leaves its length unchanged. Negative and
      // out-of-range indexes succeed without touching the backing store.
      movImm(dest, 1, ctx);
      patchJump(done, ctx.instructs.length, ctx);
      return true;
    }
    return false;
  }

  const unary = expression as ts.DeleteExpression;
  if (unary.expression.kind === SyntaxKind.PropertyAccessExpression) {
    const access = objectAccess(unary.expression, ctx);
    if (!access) return false;
    return clearDeletedProperty(dest, access.base, access.offset, access.slot, ctx);
  }
  if (unary.expression.kind === SyntaxKind.ElementAccessExpression) {
    const element = unary.expression as ts.ElementAccessExpression;
    if (element.expression.kind !== SyntaxKind.Identifier || !element.argumentExpression)
      return false;
    const property = evalString(element.argumentExpression, ctx);
    if (property !== null) {
      const objectId = readIntern(identifierText(element.expression as ts.Identifier), ctx);
      const layout = objectId < 0 ? -1 : (ctx.objectLayouts[objectId] ?? -1);
      const slot = layout < 0 ? -1 : objectPropertySlot(layout, property, ctx);
      if (slot < 0) return false;
      const base = nameValueRegister(objectId, dest === 8 ? 9 : 8, ctx);
      if (base === undefined || base === dest) return false;
      const offset = (slot - ctx.objectPropStarts[layout]) * 8;
      return clearDeletedProperty(dest, base, offset, slot, ctx);
    }
    const buffer = getBuffer(identifierText(element.expression as ts.Identifier), ctx);
    const length = buffer < 0 ? undefined : ctx.bufferLengths[buffer];
    const argument = element.argumentExpression;
    const elementIndex = argument.kind === SyntaxKind.NumericLiteral
      ? undefined
      : argument.kind === SyntaxKind.Identifier
        ? readNumericConstant(readIntern(identifierText(argument as ts.Identifier), ctx), ctx)
        : undefined;
    if (buffer < 0 || ctx.arrayVars[buffer] !== 1 ||
        typeof length !== "number" || !Number.isSafeInteger(length) || length < 0 ||
        elementIndex === undefined || !Number.isSafeInteger(elementIndex))
      return false;
    if (elementIndex >= 0 && elementIndex < length) {
      const displacement = elementIndex * 8;
      if (!Number.isSafeInteger(displacement) || displacement > 0x7fffffff)
        return false;
      const base = nameValueRegister(buffer, dest === 8 ? 9 : 8, ctx);
      if (base === undefined || base === dest) return false;
      storeElemImm(base, displacement, 0, 8, ctx);
    }
    movImm(dest, 1, ctx);
    return true;
  }
  return false;
}

function applyTableCompoundWithExpr(
  dest: number, operator: number, table: AstTable, right: number, ctx: CompilerContext,
): boolean {
  return applyTableCompound(dest, operator, table, right, ctx, evalExpression);
}

function evaluateFloatValue(source: ts.Expression, ctx: CompilerContext): boolean {
  return floatValue(source, ctx, evalExpression, callExpression);
}

function evaluateMaterializedObjectValue(
  dest: number, table: AstTable, index: number, ctx: CompilerContext,
): boolean {
  return evalExpression(dest, table, ctx, index);
}

// Fill a source-table array using independent runtime allocations for children.
// Metadata for every level is appended to the runtime registry's SoA lanes.
function initializeSourceArrayElements(
  base: number,
  table: AstTable,
  index: number,
  ctx: CompilerContext,
  evaluate: (dest: number, table: AstTable, ctx: CompilerContext, index: number) => boolean,
): boolean {
  const elements = arrayLiteralElements(table, index);
  if (elements === undefined) return false;

  for (let elementIndex = 0; elementIndex < elements.length; elementIndex++) {
    const element = elements[elementIndex];
    const kind = table.kinds[element];
    const displacement = elementIndex * 8;
    if (!Number.isSafeInteger(displacement) || displacement > 0x7fffffff) return false;
    // The allocation is zero-filled, so a sparse slot already represents
    // undefined. Every present element uses the common evaluator, which also
    // handles booleans, null, arithmetic, object literals, calls, and nesting.
    if (kind === SyntaxKind.OmittedExpression) continue;

    pushReg(base, ctx);
    const lowered = evaluate(R_RAX, table, ctx, element);
    popReg(base, ctx);
    if (!lowered) return false;
    storeElem(base, displacement, R_RAX, 8, ctx);
  }
  return true;
}


//  an assignment to an identifier target: `x = e`, `x += e`, ...
export function assignment(be: ts.BinaryExpression | AstTable, ctx: CompilerContext, index = -1): boolean {
  if (index >= 0) return assignTableAssignment(be as AstTable, index, ctx, {
    evaluate: evalExpression,
    applyCompound: applyTableCompoundWithExpr,
    setInteger: setIntegerVariable,
    isInteger: isIntegerExpression,
    isFloat: isFloatTableExpression,
    floatAssignment: applyFloatTableAssignment,
  });
  be = be as ts.BinaryExpression;
  if (be.left.kind === SyntaxKind.ElementAccessExpression)
    return assignElementExpression(be, ctx, expr);

  if (be.left.kind === SyntaxKind.PropertyAccessExpression) {
    if (be.operatorToken.kind !== SyntaxKind.EqualsToken) return false;
    const access = objectAccess(be.left, ctx);
    if (!access) return false;
    return storeObjectProperty(access, be.right, ctx, evalExpression, typeofExpression, isFloatExpression);
  }

  if (be.left.kind !== SyntaxKind.Identifier) return false;
  const nameId = readIntern(identifierText(be.left as ts.Identifier), ctx);
  const dest = assignmentDestination(nameId, ctx);
  if (dest === undefined) return false;

  if (be.operatorToken.kind === SyntaxKind.EqualsToken) {
    const assignedBoolean = typeofExpression(be.right, ctx) === "boolean";
    if (assignedBoolean ? !booleanValue(dest, be.right, ctx) : !expr(dest, be.right, ctx)) return false;
    commitVariableDestination(nameId, dest, ctx);
    ctx.floatVars[nameId] = isFloatExpression(be.right, ctx) ? 1 : 0;
    ctx.booleanVars[nameId] = assignedBoolean ? 1 : 0;
    ctx.integerVars[nameId] = typeofExpression(be.right, ctx) === "number" &&
      !isFloatExpression(be.right, ctx) ? 1 : 0;
    return true;
  }

  loadVariableDestination(nameId, dest, ctx);
  const plain = compoundOpOf(be.operatorToken.kind);
  if (plain !== undefined && plain !== BIN_MOD &&
      plain !== BIN_AND && plain !== BIN_OR && plain !== BIN_XOR &&
      plain !== BIN_SHL && plain !== BIN_SHR && plain !== BIN_USHR &&
      (ctx.floatVars[nameId] === 1 || isFloatExpression(be.right, ctx))) {
    if (!floatAssignment(dest, plain, be.left, be.right, ctx, evaluateFloatValue)) return false;
    commitVariableDestination(nameId, dest, ctx);
    ctx.floatVars[nameId] = 1;
    ctx.booleanVars[nameId] = 0;
    ctx.integerVars[nameId] = 0;
    return true;
  }
  const integerCompound = plain === BIN_ADD || plain === BIN_SUB || plain === BIN_MUL ||
    plain === BIN_MOD || plain === BIN_AND || plain === BIN_OR || plain === BIN_XOR ||
    plain === BIN_SHL || plain === BIN_SHR || plain === BIN_USHR;
  const wasBoolean = ctx.booleanVars[nameId] === 1;
  const previousInteger = ctx.integerVars[nameId] ?? 0;
  if (wasBoolean && integerCompound) ctx.integerVars[nameId] = 1;
  if (plain === undefined || !applyExpressionOperation(dest, plain, be.right, ctx, { evaluate: evalExpression, resolveOperand, containsDivMod })) {
    if (wasBoolean && integerCompound) ctx.integerVars[nameId] = previousInteger;
    return false;
  }
  commitVariableDestination(nameId, dest, ctx);
  ctx.floatVars[nameId] = 0;
  const operator = be.operatorToken.kind;
  const logicalAssignment = operator === SyntaxKind.AmpersandAmpersandEqualsToken ||
    operator === SyntaxKind.BarBarEqualsToken || operator === SyntaxKind.QuestionQuestionEqualsToken;
  ctx.booleanVars[nameId] = logicalAssignment &&
    typeofExpression(be.left, ctx) === "boolean" &&
    typeofExpression(be.right, ctx) === "boolean" ? 1 : 0;
  ctx.integerVars[nameId] = !logicalAssignment &&
    isTypeScriptIntegerExpression(be.left, ctx) &&
    isTypeScriptIntegerExpression(be.right, ctx) ? 1 : 0;
  return true;
}

// Emit register allocation / initialization for a variable declaration list.
function declareTableVariable(list: AstTable, ctx: CompilerContext, declaration: number, flags: number): void {
    if (ctx.materializedConstants.get(list)?.has(declaration)) return;
    const binding = list.firstChildren[declaration];
    let nameNode = list.nextSiblings[binding];
    const nameId = astInternId(list, binding, ctx);
    let reg: number | undefined;
    if (nameNode === -1) {
      reg = variableDestination(nameId, ctx);
      ctx.undefinedVars[nameId] = 1;
      if (reg !== undefined) {
        movImm(reg, 0, ctx);
        commitVariableDestination(nameId, reg, ctx);
      }
      return;
    }
    // Fold static string expressions into stringVals before call lowering.
    // This includes grouped '+' concatenations such as (left + middle) + right;
    // evalSourceString rejects non-string or runtime operands, so numeric
    // arithmetic remains on the normal expression-lowering path.
    const kind = list.kinds[nameNode];
    if (ctx.localNames === null && kind === SyntaxKind.ArrowFunction &&
        funcIndexInSourceById(nameId, list, ctx) !== -1)
      return;
    const constStringExpression = (flags & AST_FLAG_CONST) !== 0 &&
      (kind === SyntaxKind.BinaryExpression || kind === SyntaxKind.ParenthesizedExpression);
    if (kind === SyntaxKind.StringLiteral ||
        kind === SyntaxKind.NoSubstitutionTemplateLiteral ||
        kind === SyntaxKind.TemplateExpression ||
        constStringExpression) {
      const staticString = evalSourceString(list, nameNode, ctx);
      if (staticString !== undefined) {
        writeU32(ctx.stringVals, nameId, writeIntern(staticString, ctx) + 1);
        return;
      }
    }
    if (list.kinds[nameNode] === SyntaxKind.ElementAccessExpression) {
      const receiver = list.firstChildren[nameNode];
      const indexNode = receiver === -1 ? -1 : list.nextSiblings[receiver];
      const receiverString = receiver === -1 ? undefined : evalSourceString(list, receiver, ctx);
      const stringIndex = indexNode === -1 ? undefined : constantNumber(list, indexNode, ctx);
      if (receiverString !== undefined && stringIndex !== undefined &&
          Number.isInteger(stringIndex) && stringIndex >= 0 && stringIndex < receiverString.length) {
        const value = receiverString.charCodeAt(stringIndex);
        const constantIndex = ctx.constantIds.indexOf(nameId);
        if (constantIndex === -1) {
          ctx.constantIds.push(nameId);
          ctx.constantValues.push(value);
        } else {
          ctx.constantValues[constantIndex] = value;
        }
        return;
      }
    }
    if ((flags & AST_FLAG_CONST) !== 0 && (flags & AST_FLAG_EXPORTED) === 0 &&
        list.kinds[nameNode] === SyntaxKind.NumericLiteral) {
      const value = numericLiteralValue(list, nameNode);
      const constantIndex = ctx.constantIds.indexOf(nameId);
      if (constantIndex === -1) {
        ctx.constantIds.push(nameId);
        ctx.constantValues.push(value);
      }
      return;
    }
    // Preserve the element width when a local binding aliases a sequence
    // stored in CompilerContext. Otherwise messages[0] and similar accesses
    // lose the backing-array metadata even though the pointer was loaded.
    if (kind === SyntaxKind.PropertyAccessExpression || kind === SyntaxKind.ElementAccessExpression) {
      const sequenceSize = contextSequenceElementSize(list, nameNode, ctx);
      if (sequenceSize !== undefined) {
        ctx.bufferSizes[nameId] = sequenceSize;
        ctx.arrayVars[nameId] = 1;
      }
    }
    if (list.kinds[nameNode] === SyntaxKind.ObjectLiteralExpression) {
      reg = variableDestination(nameId, ctx);
      if (reg === undefined) return;
      const layout = materializeObjectLiteral(reg, list, nameNode, ctx, evaluateMaterializedObjectValue);
      if (layout === undefined) {
        addWarning(ctx, `object literal at byte ${list.starts[nameNode]} is not lowered`);
        return;
      }
      commitVariableDestination(nameId, reg, ctx);
      ctx.objectLayouts[nameId] = layout;
      return;
    }
    if (list.kinds[nameNode] === SyntaxKind.StringLiteral) {
      writeU32(ctx.stringVals, nameId, writeIntern(astLiteralText(list, nameNode), ctx) + 1);
      return;
    }
    // Propagate compile-time string bindings through local aliases. These
    // bindings live in stringVals rather than a machine register, so the
    // generic identifier evaluator cannot materialize them.
    if (list.kinds[nameNode] === SyntaxKind.Identifier) {
      const sourceId = astNameId(list, nameNode, ctx);
      const sourceString = sourceId === -1 ? undefined : readU32(ctx.stringVals, sourceId);
      if (sourceString !== undefined && sourceString !== 0) {
        writeU32(ctx.stringVals, nameId, sourceString);
        return;
      }
    }
    if (list.kinds[nameNode] === SyntaxKind.ArrayLiteralExpression) {
      const elements = arrayLiteralElements(list, nameNode);
      if (elements === undefined) {
        addWarning(ctx, `array literal spread at byte ${list.starts[nameNode]} requires a nested array literal source`);
        return;
      }
      reg = allocArrayById(nameId, elements.length, ctx);
      if (reg === undefined) return;
      if (!initializeSourceArrayElements(reg, list, nameNode, ctx, evalExpression)) {
        addWarning(ctx, `array literal at byte ${list.starts[nameNode]} contains an element that is not lowered`);
        return;
      }
      ctx.integerArrayVars[nameId] = elements.length > 0 &&
        elements.every(element => isIntegerExpression(list, element, ctx)) ? 1 : 0;
      if (elements.length > 0 && elements.every(element => isStringValue(list, element, ctx)))
        ctx.bufferSigned[nameId] = 1;
      return;
    }
    if (list.kinds[nameNode] === SyntaxKind.NewExpression) {
      const first = list.firstChildren[nameNode];
      // The source AST stores a NewExpression as its constructor followed by
      // type arguments (when present) and direct argument nodes. Older AST
      // producers may wrap the constructor and arguments in a CallExpression.
      const call = first !== -1 && list.kinds[first] === SyntaxKind.CallExpression
        ? first : -1;
      const callee = call !== -1 ? list.firstChildren[call] : first;
      let argument = callee === -1 ? -1 : list.nextSiblings[callee];
      while (argument !== -1 &&
          (list.kinds[argument] === SyntaxKind.TypeReference ||
           list.kinds[argument] === SyntaxKind.TypeArgument)) argument = list.nextSiblings[argument];
      const lastArgument = argument === -1 ? -1 : list.nextSiblings[argument];
      const arrayBufferSize = arrayBufferCapacity(list, nameNode, ctx);
      if (arrayBufferSize !== undefined && allocArrayBufferById(nameId, arrayBufferSize, ctx))
        return;
      const dataViewSource = dataViewSourceId(list, nameNode, ctx);
      if (dataViewSource !== undefined && allocDataViewByIds(nameId, dataViewSource, ctx))
        return;
      if (callee !== -1 && list.kinds[callee] === SyntaxKind.Identifier && argument !== -1 &&
          lastArgument === -1 && astTextEquals(list, callee, "Bytes") === true &&
          list.kinds[argument] === SyntaxKind.PropertyAccessExpression) {
        const receiver = list.firstChildren[argument];
        const property = receiver === -1 ? -1 : list.nextSiblings[receiver];
        if (receiver !== -1 && property !== -1 &&
            list.kinds[receiver] === SyntaxKind.Identifier &&
            astTextEquals(list, property, "length") === true &&
            allocBytesFromCStringById(nameId, astNameId(list, receiver, ctx), ctx))
          return;
      }
      const byteCapacity = byteInstanceCapacity(list, nameNode);
      if (callee !== -1 && list.kinds[callee] === SyntaxKind.Identifier &&
          astTextEquals(list, callee, "Bytes") === true && byteCapacity !== undefined &&
          allocDynamicBytesById(nameId, byteCapacity, ctx))
        return;
      if (callee !== -1 && list.kinds[callee] === SyntaxKind.Identifier &&
          astTextEquals(list, callee, "Bytes") === true && argument === -1 &&
          allocDynamicBytesById(nameId, 8192, ctx))
        return;
      const capacity = argument === -1 ? undefined : constantNumber(list, argument, ctx);
      if (callee !== -1 && list.kinds[callee] === SyntaxKind.Identifier && argument !== -1 &&
          lastArgument === -1 && capacity !== undefined && Number.isSafeInteger(capacity) && capacity >= 0 &&
          allocTypedArrayByIds(nameId, astInternId(list, callee, ctx), capacity, ctx))
        return;
    }
    reg = variableDestination(nameId, ctx);
    if (reg === undefined) return;
    setIntegerVariable(ctx, nameId, isIntegerExpression(list, nameNode, ctx));
    ctx.floatVars[nameId] = isFloatTableExpression(list, nameNode, ctx) ? 1 : 0;
    const assignedType = tableTypeof(list, nameNode, ctx);
    ctx.booleanVars[nameId] = assignedType === "boolean" ? 1 : 0;
    ctx.undefinedVars[nameId] = assignedType === "undefined" ? 1 : 0;
    ctx.nullVars[nameId] = tableIsNull(list, nameNode, ctx) ? 1 : 0;
    if (isRuntimeStringExpression(list, nameNode)) ctx.runtimeStringVars[nameId] = 1;
    const expressionCheckpoint = ctx.instructs.length;
    if (expr(reg, list, ctx, nameNode)) commitVariableDestination(nameId, reg, ctx);
    else {
      ctx.instructs.length = expressionCheckpoint;
      if (isFloatTableExpression(list, nameNode, ctx))
        addWarning(ctx, `float expression at byte ${list.starts[nameNode]} cannot be lowered`);
    }
    if (list.kinds[nameNode] === SyntaxKind.CallExpression) {
      const layout = objectReturnLayout(list, nameNode, ctx);
      if (layout >= 0) ctx.objectLayouts[nameId] = layout;
      const arrayInfo = functionReturnArrayInfo(list, nameNode, ctx);
      if (arrayInfo !== undefined) {
        ctx.bufferSizes[nameId] = arrayInfo.size;
        ctx.arrayVars[nameId] = 1;
        ctx.bufferSigned[nameId] = arrayInfo.stringElements ? 1 : 0;
        ctx.integerArrayVars[nameId] = arrayInfo.integerElements ? 1 : 0;
      }
      if (isTextEncoderEncodeCall(list, nameNode))
        registerTextEncoderResult(nameId, ctx);
    }
    return;

}

function declareTableVariables(list: AstTable, ctx: CompilerContext, index: number): void {
  const flags = list.flags[index];
  for (let child = list.firstChildren[index]; child !== -1; child = list.nextSiblings[child]) {
    if (list.kinds[child] === SyntaxKind.VariableDeclaration) {
      declareTableVariable(list, ctx, child, flags);
    } else if (list.kinds[child] === SyntaxKind.VariableDeclarationList) {
      for (let declaration = list.firstChildren[child]; declaration !== -1; declaration = list.nextSiblings[declaration]) {
        if (list.kinds[declaration] === SyntaxKind.VariableDeclaration)
          declareTableVariable(list, ctx, declaration, flags);
      }
    }
  }
}

export function declareVariables(list: ts.VariableDeclarationList | AstTable, ctx: CompilerContext, index = -1): void {
  if (index >= 0) {
    declareTableVariables(list as AstTable, ctx, index);
    return;
  }
  for (const decl of list.declarations) {
    if (decl.name.kind !== SyntaxKind.Identifier) {
      warnUnsupported(decl, "destructured variable declarations are not supported", ctx);
      continue;
    }
    const name = identifierText(decl.name as ts.Identifier);
    if (!decl.initializer) {
      warnUnsupported(decl, `uninitialized variable \"${name}\" is not implemented`, ctx);
      continue;
    }

    // String variable or string concatenation
    const strVal = evalString(decl.initializer, ctx);
    if (strVal !== null) {
      writeU32(ctx.stringVals, writeIntern(name, ctx), writeIntern(strVal, ctx) + 1);
      continue;
    }

    // `new Uint8Array(n)` and friends: allocate the backing bytes.
    if (decl.initializer.kind === SyntaxKind.NewExpression) {
      const ne = decl.initializer as ts.NewExpression;
      if (allocBlob(name, ne, ctx)) continue;
      if (allocTypedArray(name, ne, ctx)) continue;
    }

    if (decl.initializer.kind === SyntaxKind.ArrayLiteralExpression) {
      const elements = (decl.initializer as ts.ArrayLiteralExpression).elements;
      let hasHole = false;
      for (const element of elements)
        if (element.kind === SyntaxKind.OmittedExpression) { hasHole = true; break; }
      if (hasHole) {
        warnUnsupported(decl.initializer, "array holes are not supported", ctx);
        continue;
      }
      initializeArray(name, elements, ctx, expr);
      continue;
    }

    if (decl.initializer.kind === SyntaxKind.ObjectLiteralExpression) {
      const assignments = objectAssignments(decl.initializer as ts.ObjectLiteralExpression);
      if (!assignments) {
        warnUnsupported(decl.initializer, "object methods, spreads, and non-identifier keys are not supported", ctx);
        continue;
      }
      const allocated = allocateObject(name, assignments, ctx);
      if (allocated) initializeObject(allocated.base, allocated.layout, assignments, ctx, expr, typeofExpression, isFloatExpression);
      continue;
    }

    const nameId = writeIntern(name, ctx);
    const reg = variableDestination(nameId, ctx);
    if (reg === undefined) continue;
    ctx.booleanVars[nameId] = typeofExpression(decl.initializer, ctx) === "boolean" ? 1 : 0;
    ctx.floatVars[nameId] = isFloatExpression(decl.initializer, ctx) ? 1 : 0;
    ctx.integerVars[nameId] = typeofExpression(decl.initializer, ctx) === "number" &&
      !isFloatExpression(decl.initializer, ctx) ? 1 : 0;


    const runtimeBasename = decl.initializer.kind === SyntaxKind.CallExpression &&
      (decl.initializer as ts.CallExpression).expression.kind === SyntaxKind.PropertyAccessExpression &&
      identifierText(((decl.initializer as ts.CallExpression).expression as ts.PropertyAccessExpression).name) === "basename" &&
      ((decl.initializer as ts.CallExpression).expression as ts.PropertyAccessExpression).expression.kind === SyntaxKind.Identifier &&
      identifierText(((decl.initializer as ts.CallExpression).expression as ts.PropertyAccessExpression).expression as ts.Identifier) === "path" &&
      (decl.initializer as ts.CallExpression).arguments.length === 1 &&
      bunArgIndex((decl.initializer as ts.CallExpression).arguments[0]) !== undefined;
    if (runtimeBasename || bunArgIndex(decl.initializer) !== undefined ||
        decl.initializer.kind === SyntaxKind.BinaryExpression &&
        (decl.initializer as ts.BinaryExpression).operatorToken.kind === SyntaxKind.QuestionQuestionToken &&
        bunArgIndex((decl.initializer as ts.BinaryExpression).left) !== undefined)
      ctx.runtimeStringVars[nameId] = 1;

    if (decl.initializer.kind === SyntaxKind.CallExpression) {
      const result = callExpression(decl.initializer as ts.CallExpression, ctx, expr);
      if (result === undefined) continue;
      if (result !== reg) movReg(reg, result, ctx);
    } else if (typeofExpression(decl.initializer, ctx) === "boolean"
      ? !booleanValue(reg, decl.initializer, ctx)
      : !expr(reg, decl.initializer, ctx)) continue;
    commitVariableDestination(nameId, reg, ctx);
  }
}





//  an increment step: i++, ++i, i--, --i, i += n, i = i + n, ...
export function step(expression: ts.Expression | AstTable, ctx: CompilerContext, index = -1): void {
  loopStep(expression, ctx, index, {
    assignment,
    updateName: updateNameByOne,
    updateProperty: updateObjectPropertyByOne,
  });
}

export function evalCall(callExpr: ts.CallExpression, ctx: CompilerContext): number | undefined {
  return callExpression(callExpr, ctx, expr);
}

export { resolveLegacyCondition as resolveCondition, resolveLegacyCondition as resolveConditionAst };
