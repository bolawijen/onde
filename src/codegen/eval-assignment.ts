import { AST_FLAG_OPTIONAL_ACCESS, type AstTable } from "../parser/ast";
import { readIntern, writeIntern } from "../name";
import { SyntaxKind } from "../parser/syntax";
import { astText, astNameId } from "./ast-text";
import type { CompilerContext } from "./context";
import { tableNameDestination, loadTableName, storeTableName, nameValueRegister } from "./eval-storage";
import { compoundOpOf } from "./ops";
import { applyBinaryOperation } from "./eval-arithmetic";
import { assignTableElement } from "./eval-buffer-assignment";
import { tableObjectAccess } from "./eval-property-access";
import { objectValueLayout } from "./eval-object-layout";
import { addImm, loadElem, movImm, popReg, pushReg, storeElem, subImm } from "./control-flow";
import { evalSourceString, stringAddr, PROP_BOOLEAN, PROP_FLOAT, PROP_NUMBER, PROP_STRING, PROP_OBJECT, PROP_UNKNOWN, PROP_UNDEFINED, objectPropertySlotById } from "./tables";
import { registerObjectLiteral } from "./object-literal";
import { AST_FLAG_LOGICAL_AND, AST_FLAG_LOGICAL_OR, type AstTable } from "../parser/ast";
import { isStringValue, knownTruthiness } from "./eval-predicates";
import { constantNumber } from "./eval-constants";
import { writeU32 } from "./args";
import { tableIsNull, tableTypeof } from "./call-types";
import { staticElementPropertyKey } from "./element-property-key";
import { floatTableCompoundFromValue, isFloatTableExpression } from "./arith";
import { isIntegerExpression } from "./eval-integers";


type TableEvaluator = (dest: number, table: AstTable, ctx: CompilerContext, index: number) => boolean;
type CompoundAssignment = (dest: number, operator: number, table: AstTable, right: number, ctx: CompilerContext) => boolean;
type IntegerAnalysis = (table: AstTable, index: number, ctx: CompilerContext) => boolean | undefined;
type AssignmentCallbacks = {
  evaluate: TableEvaluator;
  applyCompound: CompoundAssignment;
  floatAssignment: (
    dest: number, table: AstTable, left: number, right: number, operator: number, ctx: CompilerContext,
  ) => boolean;
  setInteger: (ctx: CompilerContext, nameId: number, value: boolean | undefined) => void;
  isInteger: IntegerAnalysis;
  isFloat: (table: AstTable, index: number, ctx: CompilerContext) => boolean;
};

export function applyTableCompound(
  dest: number, operator: number, table: AstTable, right: number, ctx: CompilerContext,
  evaluate: (dest: number, table: AstTable, ctx: CompilerContext, index: number) => boolean,
): boolean {
  const op = compoundOpOf(operator);
  return op !== undefined && applyBinaryOperation(dest, op, table, right, ctx, evaluate);
}

function isNumericPropertyAdditionOperand(table: AstTable, index: number, ctx: CompilerContext): boolean {
  const kind = table.kinds[index];
  if (kind === SyntaxKind.NumericLiteral || kind === SyntaxKind.TrueKeyword ||
      kind === SyntaxKind.FalseKeyword) return true;
  if (kind === SyntaxKind.Identifier) {
    const nameId = astNameId(table, index, ctx);
    return nameId >= 0 && (ctx.integerVars[nameId] === 1 || ctx.floatVars[nameId] === 1 ||
      ctx.booleanVars[nameId] === 1);
  }
  if (kind === SyntaxKind.ParenthesizedExpression) {
    const expression = table.firstChildren[index];
    return expression >= 0 && isNumericPropertyAdditionOperand(table, expression, ctx);
  }
  if (kind === SyntaxKind.AsExpression || kind === SyntaxKind.TypeAssertionExpression ||
      kind === SyntaxKind.SatisfiesExpression || kind === SyntaxKind.NonNullExpression) {
    const expression = table.firstChildren[index];
    return expression >= 0 && isNumericPropertyAdditionOperand(table, expression, ctx);
  }
  if (kind === SyntaxKind.PrefixUnaryExpression) {
    const operand = table.firstChildren[index];
    const operator = table.operatorKinds[index];
    return operand >= 0 && (operator === SyntaxKind.MinusToken || operator === SyntaxKind.PlusToken || operator === SyntaxKind.TildeToken) &&
      isNumericPropertyAdditionOperand(table, operand, ctx);
  }
  if (kind === SyntaxKind.PostfixUnaryExpression) {
    const operand = table.firstChildren[index];
    const operator = table.operatorKinds[index];
    return operand >= 0 && (operator === SyntaxKind.PlusPlusToken || operator === SyntaxKind.MinusMinusToken) &&
      isNumericPropertyAdditionOperand(table, operand, ctx);
  }
  if (kind === SyntaxKind.ConditionalExpression) {
    const condition = table.firstChildren[index];
    const whenTrue = condition >= 0 ? table.nextSiblings[condition] : -1;
    const whenFalse = whenTrue >= 0 ? table.nextSiblings[whenTrue] : -1;
    return whenTrue >= 0 && whenFalse >= 0 &&
      isNumericPropertyAdditionOperand(table, whenTrue, ctx) &&
      isNumericPropertyAdditionOperand(table, whenFalse, ctx);
  }
  if (kind === SyntaxKind.BinaryExpression) {
    const logicalFlags = table.flags?.[index] ?? 0;
    if (logicalFlags & (AST_FLAG_LOGICAL_AND | AST_FLAG_LOGICAL_OR)) {
      const left = table.firstChildren[index];
      const right = left >= 0 ? table.nextSiblings[left] : -1;
      // A logical expression is numeric only when every possible result is numeric.
      return left >= 0 && right >= 0 &&
        isNumericPropertyAdditionOperand(table, left, ctx) &&
        isNumericPropertyAdditionOperand(table, right, ctx);
    }
    const operator = table.operatorKinds[index];
    // Folded numeric expressions are numeric regardless of whether the
    // parser/backend has a dedicated lowering path for their operator.
    // This also covers exponentiation with compile-time identifier operands.
    if (constantNumber(table, index, ctx) !== undefined) return true;
    // JavaScript arithmetic and bitwise operators other than + coerce
    // their operands to Number and produce a numeric result. Do not require
    // local variable type metadata here: inferred operands such as `base ** exponent`
    // may not have been marked in the variable-type tables yet.
    if (operator === SyntaxKind.MinusToken || operator === SyntaxKind.AsteriskToken || operator === SyntaxKind.SlashToken || operator === SyntaxKind.PercentToken ||
        operator === SyntaxKind.AsteriskAsteriskToken || operator === SyntaxKind.AmpersandToken || operator === SyntaxKind.BarToken || operator === SyntaxKind.CaretToken ||
        operator === SyntaxKind.LessThanLessThanToken || operator === SyntaxKind.GreaterThanGreaterThanToken || operator === SyntaxKind.GreaterThanGreaterThanGreaterThanToken) return true;
    if (operator !== SyntaxKind.PlusToken) return false;
    const left = table.firstChildren[index];
    const right = left >= 0 ? table.nextSiblings[left] : -1;
    return left >= 0 && right >= 0 &&
      isNumericPropertyAdditionOperand(table, left, ctx) &&
      isNumericPropertyAdditionOperand(table, right, ctx);
  }
  return false;
}

export function assignTableIdentifierValue(
  table: AstTable, left: number, right: number, operator: number, ctx: CompilerContext,
  callbacks: AssignmentCallbacks,
): boolean {
  const dest = tableNameDestination(table, left, ctx);
  if (dest === undefined) return false;
  const assignedBoolean = operator === SyntaxKind.EqualsToken
    ? tableTypeof(table, right, ctx) === "boolean"
    : (operator === SyntaxKind.AmpersandAmpersandEqualsToken || operator === SyntaxKind.BarBarEqualsToken || operator === SyntaxKind.QuestionQuestionEqualsToken) &&
      tableTypeof(table, left, ctx) === "boolean" &&
      tableTypeof(table, right, ctx) === "boolean";
  const leftIsFloat = callbacks.isFloat(table, left, ctx);
  const rightIsFloat = callbacks.isFloat(table, right, ctx);
  const usesFloat = leftIsFloat || rightIsFloat;
  const floatCompound = operator === SyntaxKind.PlusEqualsToken || operator === SyntaxKind.MinusEqualsToken ||
    operator === SyntaxKind.AsteriskEqualsToken || operator === SyntaxKind.SlashEqualsToken;
  const numericOperand = (index: number) =>
    callbacks.isInteger(table, index, ctx) === true ||
    callbacks.isFloat(table, index, ctx) ||
    tableTypeof(table, index, ctx) === "boolean";
  const assignedFloat = operator === SyntaxKind.EqualsToken
    ? rightIsFloat
    : usesFloat && floatCompound &&
      numericOperand(left) && numericOperand(right);
  const integerCompound = operator === SyntaxKind.PlusEqualsToken ||
    operator === SyntaxKind.MinusEqualsToken || operator === SyntaxKind.AsteriskEqualsToken ||
    operator === SyntaxKind.PercentEqualsToken || operator === SyntaxKind.AmpersandEqualsToken ||
    operator === SyntaxKind.BarEqualsToken || operator === SyntaxKind.CaretEqualsToken ||
    operator === SyntaxKind.LessThanLessThanEqualsToken ||
    operator === SyntaxKind.GreaterThanGreaterThanEqualsToken ||
    operator === SyntaxKind.GreaterThanGreaterThanGreaterThanEqualsToken;
  const nameId = astNameId(table, left, ctx);
  if (operator !== SyntaxKind.EqualsToken && nameId >= 0 && ctx.undefinedVars[nameId] === 1)
    return false;
  const leftWasBoolean = nameId >= 0 && ctx.booleanVars[nameId] === 1;
  if (operator === SyntaxKind.EqualsToken) {
    if (!callbacks.evaluate(dest, table, ctx, right)) return false;
  } else if (usesFloat) {
    // Only the four IEEE-754 arithmetic compound operators have a native
    // lowering. Bitwise/modulo/exponentiation on float bit-patterns is invalid.
    const checkpoint = ctx.instructs.length;
    if (!assignedFloat ||
        !callbacks.floatAssignment(dest, table, left, right, operator, ctx)) {
      ctx.instructs.length = checkpoint;
      recordWarning(ctx, `float compound assignment at byte ${table.starts[left]} cannot be lowered`);
      return false;
    }
  } else {
    loadTableName(table, left, dest, ctx);
    if (leftWasBoolean && integerCompound) callbacks.setInteger(ctx, nameId, true);
    if (!callbacks.applyCompound(dest, operator, table, right, ctx)) {
      if (leftWasBoolean && integerCompound) callbacks.setInteger(ctx, nameId, false);
      return false;
    }
  }
  storeTableName(table, left, dest, ctx);
  // A mutable binding's previous string literal is no longer a compile-time
  // constant after any assignment. Invalidate it before later computed keys
  // or shorthand values consult evalSourceString().
  if (nameId >= 0) writeU32(ctx.stringVals, nameId, 0);
  ctx.floatVars[nameId] = assignedFloat ? 1 : 0;
  ctx.booleanVars[nameId] = assignedBoolean ? 1 : 0;
  ctx.undefinedVars[nameId] = operator === SyntaxKind.EqualsToken &&
    tableTypeof(table, right, ctx) === "undefined" ? 1 : 0;
  ctx.nullVars[nameId] = operator === SyntaxKind.EqualsToken && tableIsNull(table, right, ctx) ? 1 : 0;
  const integerRight = callbacks.isInteger(table, right, ctx) ||
    tableTypeof(table, right, ctx) === "boolean" ||
    tableTypeof(table, right, ctx) === "number" && !callbacks.isFloat(table, right, ctx);
  const remainsInteger = integerCompound &&
    callbacks.isInteger(table, left, ctx) && integerRight;
  callbacks.setInteger(ctx, nameId, assignedFloat ? false :
    operator === SyntaxKind.EqualsToken ? callbacks.isInteger(table, right, ctx) :
    remainsInteger ? true : undefined);
  return true;
}


function tablePropertyValueType(table: AstTable, value: number, ctx: CompilerContext): number {
  const kind = table.kinds[value];
  if (kind === SyntaxKind.NullKeyword) return PROP_OBJECT;
  if (isFloatTableExpression(table, value, ctx)) return PROP_FLOAT;
  const type = tableTypeof(table, value, ctx);
  switch (type) {
    case "string": return PROP_STRING;
    case "number":
    case "bigint": return PROP_NUMBER;
    case "boolean": return PROP_BOOLEAN;
    case "object": return PROP_OBJECT;
    case "undefined": return PROP_UNDEFINED;
    default: return PROP_UNKNOWN;
  }
}

function assignTableObjectElement(
  table: AstTable,
  left: number,
  right: number,
  operator: number,
  ctx: CompilerContext,
  callbacks: AssignmentCallbacks,
): boolean | undefined {
  if ((table.flags[left] & AST_FLAG_OPTIONAL_ACCESS) !== 0) return false;
  const object = table.firstChildren[left];
  const argument = object < 0 ? -1 : table.nextSiblings[object];
  if (object < 0 || argument < 0) return false;
  const key = staticElementPropertyKey(table, argument, ctx);
  if (key === undefined) return undefined;

  const layout = objectValueLayout(table, object, ctx);
  if (layout < 0) return undefined;
  const slot = objectPropertySlotById(layout, writeIntern(key, ctx), ctx);
  // Fixed object layouts cannot grow at runtime. Do not pretend that a new
  // property was added when no slot was reserved by the literal layout.
  if (slot < 0) return false;

  const offset = (slot - ctx.objectPropStarts[layout]) * 8;
  if (!Number.isSafeInteger(offset) || offset < -0x80000000 || offset > 0x7fffffff)
    return false;

  let assignedLayout = -1;
  if (operator === SyntaxKind.EqualsToken && table.kinds[right] === SyntaxKind.ObjectLiteralExpression) {
    const registered = registerObjectLiteral(table, right, ctx);
    if (registered === undefined) return false;
    assignedLayout = registered;
  } else if (operator === SyntaxKind.EqualsToken &&
      (table.kinds[right] === SyntaxKind.Identifier ||
       table.kinds[right] === SyntaxKind.PropertyAccessExpression ||
       table.kinds[right] === SyntaxKind.CallExpression)) {
    assignedLayout = objectValueLayout(table, right, ctx);
  }

  const checkpoint = ctx.instructs.length;
  let base: number | undefined;
  if (table.kinds[object] === SyntaxKind.Identifier) {
    const id = astNameId(table, object, ctx);
    base = id < 0 ? undefined : nameValueRegister(id, 10, ctx);
  } else if (callbacks.evaluate(10, table, ctx, object)) {
    base = 10;
  }
  if (base === undefined) {
    ctx.instructs.length = checkpoint;
    return false;
  }
  const previousType = ctx.objectPropValueTypes[slot] ?? PROP_UNKNOWN;
  const staticString = operator === SyntaxKind.EqualsToken ? evalSourceString(table, right, ctx) : undefined;
  const numericValue = operator === SyntaxKind.EqualsToken ? constantNumber(table, right, ctx) : undefined;
  const rightType = tablePropertyValueType(table, right, ctx);
  const floatCompoundOperator = operator === SyntaxKind.PlusEqualsToken ||
    operator === SyntaxKind.MinusEqualsToken || operator === SyntaxKind.AsteriskEqualsToken ||
    operator === SyntaxKind.SlashEqualsToken;
  const numericPreviousType = previousType === PROP_NUMBER ||
    previousType === PROP_BOOLEAN || previousType === PROP_FLOAT;
  const stringAddition = operator === SyntaxKind.PlusEqualsToken &&
    (previousType === PROP_STRING || rightType === PROP_STRING ||
     isStringValue(table, right, ctx));
  const useFloatCompound = floatCompoundOperator && numericPreviousType &&
    (operator === SyntaxKind.SlashEqualsToken || previousType === PROP_FLOAT ||
     callbacks.isFloat(table, right, ctx)) && !stringAddition;

  // A static computed key has a precise slot type, so float lowering is safe
  // here. Unknown/object slots remain on the conservative rejection path.
  if (operator !== SyntaxKind.EqualsToken &&
      ((previousType === PROP_FLOAT || callbacks.isFloat(table, right, ctx) ||
        operator === SyntaxKind.SlashEqualsToken) && !useFloatCompound))
    return false;

  pushReg(base, ctx);
  let lowered: boolean;
  if (operator === SyntaxKind.EqualsToken) {
    if (staticString !== undefined) {
      stringAddr(11, staticString, ctx);
      lowered = true;
    } else {
      lowered = callbacks.evaluate(11, table, ctx, right);
    }
    popReg(base, ctx);
    if (!lowered) {
      ctx.instructs.length = checkpoint;
      return false;
    }
    storeElem(base, offset, 11, 8, ctx);
  } else if (useFloatCompound) {
    // Keep the stack aligned for nested RHS calls after saving the receiver.
    subImm(4, 8, ctx);
    loadElem(11, base, offset, 8, false, ctx);
    lowered = floatTableCompoundFromValue(
      11, previousType === PROP_FLOAT, table, right, operator, ctx, callbacks.evaluate,
    );
    addImm(4, 8, ctx);
    popReg(base, ctx);
    if (!lowered) {
      ctx.instructs.length = checkpoint;
      return false;
    }
    storeElem(base, offset, 11, 8, ctx);
  } else {
    loadElem(11, base, offset, 8, false, ctx);
    lowered = callbacks.applyCompound(11, operator, table, right, ctx);
    popReg(base, ctx);
    if (!lowered) {
      ctx.instructs.length = checkpoint;
      return false;
    }
    storeElem(base, offset, 11, 8, ctx);
  }
  ctx.objectPropValues[slot] = undefined;
  ctx.objectPropObjectIds[slot] = operator === SyntaxKind.EqualsToken ? assignedLayout : -1;
  if (operator === SyntaxKind.EqualsToken) {
    ctx.objectPropValueTypes[slot] = rightType;
    if (rightType === PROP_STRING && staticString !== undefined)
      ctx.objectPropValues[slot] = writeIntern(staticString, ctx);
    else if ((rightType === PROP_NUMBER || rightType === PROP_FLOAT) && numericValue !== undefined)
      ctx.objectPropValues[slot] = numericValue;
    else if (rightType === PROP_BOOLEAN &&
        (table.kinds[right] === SyntaxKind.TrueKeyword || table.kinds[right] === SyntaxKind.FalseKeyword))
      ctx.objectPropValues[slot] = table.kinds[right] === SyntaxKind.TrueKeyword ? 1 : 0;
  } else if (useFloatCompound) {
    ctx.objectPropValueTypes[slot] = PROP_FLOAT;
  } else if (operator === SyntaxKind.PlusEqualsToken && (previousType === PROP_STRING || rightType === PROP_STRING)) {
    ctx.objectPropValueTypes[slot] = PROP_STRING;
  } else if (previousType === PROP_FLOAT || rightType === PROP_FLOAT) {
    ctx.objectPropValueTypes[slot] = PROP_FLOAT;
  } else if (operator === SyntaxKind.PlusEqualsToken &&
      (previousType === PROP_NUMBER || previousType === PROP_BOOLEAN) &&
      (rightType === PROP_NUMBER || rightType === PROP_BOOLEAN)) {
    ctx.objectPropValueTypes[slot] = PROP_NUMBER;
  } else {
    ctx.objectPropValueTypes[slot] = operator === SyntaxKind.PlusEqualsToken ? PROP_UNKNOWN : PROP_NUMBER;
  }
  return true;
}

export function assignTableAssignment(
  table: AstTable, index: number, ctx: CompilerContext, callbacks: AssignmentCallbacks,
): boolean {
  const left = table.firstChildren[index];
  const right = table.nextSiblings[left];
  const operator = table.operatorKinds[index];
  if (table.kinds[left] === SyntaxKind.ElementAccessExpression) {
    const objectAssignment = assignTableObjectElement(table, left, right, operator, ctx, callbacks);
    if (objectAssignment !== undefined) return objectAssignment;
    const assigned = assignTableElement(table, left, right, ctx, callbacks.evaluate);
    if (assigned && operator === SyntaxKind.EqualsToken) {
      const receiver = table.firstChildren[left];
      if (receiver >= 0 && table.kinds[receiver] === SyntaxKind.Identifier) {
        const id = astNameId(table, receiver, ctx);
        if (id >= 0 && ctx.arrayVars[id] === 1)
          ctx.integerArrayVars[id] = ctx.integerArrayVars[id] === 1 &&
            isIntegerExpression(table, right, ctx) ? 1 : 0;
      }
    }
    return assigned;
  }
  if (table.kinds[left] === SyntaxKind.PropertyAccessExpression) {
    const access = tableObjectAccess(table, left, ctx, callbacks.evaluate);
    if (!access) return false;
    const kind = table.kinds[right];
    // Resolve layout metadata before emitting the assignment so unsupported
    // object shapes cannot leave a partially-lowered property store behind.
    let assignedLayout = -1;
    if (operator === SyntaxKind.EqualsToken && kind === SyntaxKind.ObjectLiteralExpression) {
      const layout = registerObjectLiteral(table, right, ctx);
      if (layout === undefined) return false;
      assignedLayout = layout;
    } else if (operator === SyntaxKind.EqualsToken &&
        (kind === SyntaxKind.Identifier || kind === SyntaxKind.PropertyAccessExpression || kind === SyntaxKind.CallExpression)) {
      assignedLayout = objectValueLayout(table, right, ctx);
    }

    // Snapshot property metadata before lowering the RHS. RHS evaluation can
    // itself touch object-layout metadata, so compound-assignment inference must
    // use the type that was present before the operation.
    const previousType = ctx.objectPropValueTypes[access.slot] ?? PROP_UNKNOWN;
    const numericAdditionOperand = operator === SyntaxKind.PlusEqualsToken &&
      (isNumericPropertyAdditionOperand(table, right, ctx) ||
        // A binary arithmetic expression always produces a Number under JS
        // coercion; infer this from its operator even when constant folding
        // cannot resolve identifier operands.
        table.kinds[right] === SyntaxKind.BinaryExpression &&
        [SyntaxKind.MinusToken, SyntaxKind.AsteriskToken, SyntaxKind.SlashToken,
          SyntaxKind.PercentToken, SyntaxKind.AsteriskAsteriskToken, SyntaxKind.AmpersandToken,
          SyntaxKind.BarToken, SyntaxKind.CaretToken, SyntaxKind.LessThanLessThanToken,
          SyntaxKind.GreaterThanGreaterThanToken,
          SyntaxKind.GreaterThanGreaterThanGreaterThanToken].includes(table.operatorKinds[right]));
    let compoundRight = right;
    const logicalFlags = table.flags?.[right] ?? 0;
    const logicalLeft = table.firstChildren[right];
    const logicalRight = logicalLeft >= 0 ? table.nextSiblings[logicalLeft] : -1;
    const known = logicalLeft >= 0 ? knownTruthiness(table, logicalLeft, ctx) : undefined;
    if (operator === SyntaxKind.PlusEqualsToken && table.kinds[right] === SyntaxKind.BinaryExpression &&
        logicalRight >= 0 && known !== undefined &&
        (logicalFlags & (AST_FLAG_LOGICAL_AND | AST_FLAG_LOGICAL_OR))) {
      compoundRight = logicalFlags & AST_FLAG_LOGICAL_AND
        ? (known ? logicalRight : logicalLeft)
        : (known ? logicalLeft : logicalRight);
    }
    const stringAdditionOperand = operator === SyntaxKind.PlusEqualsToken && isStringValue(table, compoundRight, ctx);
    const unresolvedLogicalOperand = operator === SyntaxKind.PlusEqualsToken &&
      table.kinds[right] === SyntaxKind.BinaryExpression &&
      (logicalFlags & (AST_FLAG_LOGICAL_AND | AST_FLAG_LOGICAL_OR)) !== 0 &&
      (logicalLeft < 0 || known === undefined);
    const floatCompoundOperator = operator === SyntaxKind.PlusEqualsToken ||
      operator === SyntaxKind.MinusEqualsToken || operator === SyntaxKind.AsteriskEqualsToken ||
      operator === SyntaxKind.SlashEqualsToken;
    const numericPreviousType = previousType === PROP_NUMBER ||
      previousType === PROP_BOOLEAN || previousType === PROP_FLOAT;
    const useFloatCompound = floatCompoundOperator && numericPreviousType &&
      (operator === SyntaxKind.SlashEqualsToken || previousType === PROP_FLOAT ||
       callbacks.isFloat(table, compoundRight, ctx)) &&
      !(operator === SyntaxKind.PlusEqualsToken &&
        (previousType === PROP_STRING || stringAdditionOperand));

    // Never pass IEEE-754 bits through integer compound lowering. Division
    // always uses SSE2 for known numeric slots because its result may fraction;
    // other float compounds are selected when either side is already float.
    if (operator !== SyntaxKind.EqualsToken &&
        ((previousType === PROP_FLOAT || callbacks.isFloat(table, compoundRight, ctx) ||
          operator === SyntaxKind.SlashEqualsToken) && !useFloatCompound))
      return false;

    // Keep the resolved receiver alive while lowering the RHS. The property
    // value is captured before RHS evaluation, preserving JS compound ordering.
    pushReg(access.base, ctx);
    let lowered: boolean;
    if (operator === SyntaxKind.EqualsToken) {
      lowered = callbacks.evaluate(11, table, ctx, right);
      popReg(10, ctx);
      if (!lowered) return false;
      storeElem(10, access.offset, 11, 8, ctx);
    } else if (useFloatCompound) {
      // One extra word keeps nested RHS calls 16-byte aligned after the
      // receiver save. Restore both stack words before the final property store.
      subImm(4, 8, ctx);
      loadElem(11, access.base, access.offset, 8, false, ctx);
      lowered = floatTableCompoundFromValue(
        11, previousType === PROP_FLOAT, table, compoundRight, operator, ctx, callbacks.evaluate,
      );
      addImm(4, 8, ctx);
      popReg(10, ctx);
      if (!lowered) {
        ctx.instructs.length = checkpoint;
        return false;
      }
      storeElem(10, access.offset, 11, 8, ctx);
    } else {
      loadElem(11, access.base, access.offset, 8, false, ctx);
      lowered = callbacks.applyCompound(11, operator, table, compoundRight, ctx);
      popReg(10, ctx);
      if (!lowered) {
        ctx.instructs.length = checkpoint;
        return false;
      }
      storeElem(10, access.offset, 11, 8, ctx);
    }
    // Preserve exact literal values for unconditional direct writes. Calls
    // and runtime updates invalidate them at their respective boundaries.
    const assignedNumber = operator === SyntaxKind.EqualsToken
      ? constantNumber(table, right, ctx) : undefined;
    ctx.objectPropValues[access.slot] = assignedNumber !== undefined &&
      Number.isSafeInteger(assignedNumber) ? assignedNumber : undefined;
    ctx.objectPropObjectIds[access.slot] = assignedLayout;
    // Compound assignment updates the existing value; its result type is
    // not necessarily the RHS type. In particular, string += identifier is
    // still a string even though the RHS AST node is only an Identifier.
    ctx.objectPropValueTypes[access.slot] = operator !== SyntaxKind.EqualsToken
      ? useFloatCompound ? PROP_FLOAT
      : unresolvedLogicalOperand ? PROP_UNKNOWN
      : stringAdditionOperand ? PROP_STRING
      : operator === SyntaxKind.PlusEqualsToken && previousType === PROP_STRING ? PROP_STRING
      : previousType === PROP_FLOAT || isFloatTableExpression(table, right, ctx) ? PROP_FLOAT
      : operator === SyntaxKind.PlusEqualsToken && (previousType === PROP_BOOLEAN || previousType === PROP_UNKNOWN) &&
        numericAdditionOperand ? PROP_NUMBER
      : operator === SyntaxKind.PlusEqualsToken && previousType === PROP_NUMBER && numericAdditionOperand ? PROP_NUMBER
      : operator !== SyntaxKind.PlusEqualsToken ? PROP_NUMBER : PROP_UNKNOWN
      : assignedLayout >= 0 ? PROP_OBJECT
      : tablePropertyValueType(table, right, ctx);
    return true;
  }
  if (table.kinds[left] !== SyntaxKind.Identifier) return false;
  return assignTableIdentifierValue(table, left, right, operator, ctx, callbacks);
}
