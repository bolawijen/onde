import type { AstTable } from "../parser/ast";
import { readIntern } from "../name";
import { SyntaxKind } from "../parser/syntax";
import { astText } from "./ast-text";
import type { CompilerContext } from "./context";
import { tableNameDestination, loadTableName, storeTableName } from "./eval-storage";
import { binOpFromOperator } from "./eval-operators";
import { BIN_POW } from "./ops";
import { applyBinaryOperation } from "./eval-arithmetic";
import { assignTableElement } from "./eval-buffer-assignment";
import { tableObjectAccess } from "./eval-property-access";
import { objectValueLayout } from "./eval-object-layout";
import { loadElem, popReg, pushReg, storeElem } from "./control-flow";
import { PROP_BOOLEAN, PROP_NUMBER, PROP_STRING, PROP_OBJECT, PROP_UNKNOWN } from "./tables";
import { registerObjectLiteral } from "./object-literal";
import { operatorText } from "../parser/ast";
import { isStringValue, knownTruthiness } from "./eval-predicates";
import { constantNumber } from "./eval-constants";


type TableEvaluator = (dest: number, table: AstTable, ctx: CompilerContext, index: number) => boolean;
type CompoundAssignment = (dest: number, operator: string, table: AstTable, right: number, ctx: CompilerContext) => boolean;
type IntegerAnalysis = (table: AstTable, index: number, ctx: CompilerContext) => boolean | undefined;
type AssignmentCallbacks = {
  evaluate: TableEvaluator;
  applyCompound: CompoundAssignment;
  setInteger: (ctx: CompilerContext, nameId: number, value: boolean | undefined) => void;
  isInteger: IntegerAnalysis;
};

export function applyTableCompound(
  dest: number, operator: string, table: AstTable, right: number, ctx: CompilerContext,
  evaluate: (dest: number, table: AstTable, ctx: CompilerContext, index: number) => boolean,
): boolean {
  const op = operator === "**=" ? BIN_POW : binOpFromOperator(operator.slice(0, -1));
  return op !== undefined && applyBinaryOperation(dest, op, table, right, ctx, evaluate);
}

function isNumericPropertyAdditionOperand(table: AstTable, index: number, ctx: CompilerContext): boolean {
  const kind = table.kinds[index];
  if (kind === SyntaxKind.NumericLiteral || kind === SyntaxKind.TrueKeyword ||
      kind === SyntaxKind.FalseKeyword) return true;
  if (kind === SyntaxKind.Identifier) {
    const nameId = readIntern(astText(table, index), ctx);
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
    const operator = operatorText(table, index);
    return operand >= 0 && (operator === "-" || operator === "+" || operator === "~") &&
      isNumericPropertyAdditionOperand(table, operand, ctx);
  }
  if (kind === SyntaxKind.PostfixUnaryExpression) {
    const operand = table.firstChildren[index];
    const operator = operatorText(table, index);
    return operand >= 0 && (operator === "++" || operator === "--") &&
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
    const source = astText(table, index);
    const operator = operatorText(table, index) ||
      (source.includes("&&") ? "&&" : source.includes("||") ? "||" : source.includes("??") ? "??" : "");
    if (operator === "&&" || operator === "||" || operator === "??") {
      const left = table.firstChildren[index];
      const right = left >= 0 ? table.nextSiblings[left] : -1;
      // A non-literal logical operand can select either side at runtime.
      // Only classify the result as numeric when both possible values are numeric.
      return left >= 0 && right >= 0 &&
        isNumericPropertyAdditionOperand(table, left, ctx) &&
        isNumericPropertyAdditionOperand(table, right, ctx);
    }
    // Folded numeric expressions are numeric regardless of whether the
    // parser/backend has a dedicated lowering path for their operator.
    // This also covers exponentiation with compile-time identifier operands.
    if (constantNumber(table, index, ctx) !== undefined) return true;
    // JavaScript arithmetic and bitwise operators other than + coerce
    // their operands to Number and produce a numeric result. Do not require
    // local variable type metadata here: inferred operands such as `base ** exponent`
    // may not have been marked in the variable-type tables yet.
    if (operator === "-" || operator === "*" || operator === "/" || operator === "%" ||
        operator === "**" || operator === "&" || operator === "|" || operator === "^" ||
        operator === "<<" || operator === ">>" || operator === ">>>") return true;
    if (operator !== "+") return false;
    const left = table.firstChildren[index];
    const right = left >= 0 ? table.nextSiblings[left] : -1;
    return left >= 0 && right >= 0 &&
      isNumericPropertyAdditionOperand(table, left, ctx) &&
      isNumericPropertyAdditionOperand(table, right, ctx);
  }
  return false;
}

export function assignTableIdentifierValue(
  table: AstTable, left: number, right: number, operator: string, ctx: CompilerContext,
  callbacks: AssignmentCallbacks,
): boolean {
  const dest = tableNameDestination(table, left, ctx);
  if (dest === undefined) return false;
  if (operator === "=") {
    if (!callbacks.evaluate(dest, table, ctx, right)) return false;
  } else {
    loadTableName(table, left, dest, ctx);
    if (!callbacks.applyCompound(dest, operator, table, right, ctx)) return false;
  }
  storeTableName(table, left, dest, ctx);
  const nameId = readIntern(astText(table, left), ctx);
  ctx.floatVars[nameId] = 0;
  ctx.booleanVars[nameId] = table.kinds[right] === SyntaxKind.TrueKeyword ||
    table.kinds[right] === SyntaxKind.FalseKeyword ? 1 : 0;
  callbacks.setInteger(ctx, nameId, operator === "=" ? callbacks.isInteger(table, right, ctx) : undefined);
  return true;
}

export function assignTableAssignment(
  table: AstTable, index: number, ctx: CompilerContext, callbacks: AssignmentCallbacks,
): boolean {
  const left = table.firstChildren[index];
  const right = table.nextSiblings[left];
  const operator = operatorText(table, index);
  if (table.kinds[left] === SyntaxKind.ElementAccessExpression)
    return assignTableElement(table, left, right, ctx, callbacks.evaluate);
  if (table.kinds[left] === SyntaxKind.PropertyAccessExpression) {
    const access = tableObjectAccess(table, left, ctx, callbacks.evaluate);
    if (!access) return false;
    const kind = table.kinds[right];
    // Resolve layout metadata before emitting the assignment so unsupported
    // object shapes cannot leave a partially-lowered property store behind.
    let assignedLayout = -1;
    if (operator === "=" && kind === SyntaxKind.ObjectLiteralExpression) {
      const layout = registerObjectLiteral(table, right, ctx);
      if (layout === undefined) return false;
      assignedLayout = layout;
    } else if (operator === "=" &&
        (kind === SyntaxKind.Identifier || kind === SyntaxKind.PropertyAccessExpression || kind === SyntaxKind.CallExpression)) {
      assignedLayout = objectValueLayout(table, right, ctx);
    }

    // Snapshot property metadata before lowering the RHS. RHS evaluation can
    // itself touch object-layout metadata, so compound-assignment inference must
    // use the type that was present before the operation.
    const previousType = ctx.objectPropValueTypes[access.slot] ?? PROP_UNKNOWN;
    const numericAdditionOperand = operator === "+=" &&
      (isNumericPropertyAdditionOperand(table, right, ctx) ||
        // A binary arithmetic expression always produces a Number under JS
        // coercion; infer this from its operator even when constant folding
        // cannot resolve identifier operands.
        table.kinds[right] === SyntaxKind.BinaryExpression &&
        ["-", "*", "/", "%", "**", "&", "|", "^", "<<", ">>", ">>>"]
          .includes(operatorText(table, right)));
    let compoundRight = right;
    if (operator === "+=" && table.kinds[right] === SyntaxKind.BinaryExpression) {
      const logicalLeft = table.firstChildren[right];
      const logicalRight = logicalLeft >= 0 ? table.nextSiblings[logicalLeft] : -1;
      const logicalOperator = operatorText(table, right);
      const known = logicalLeft >= 0 ? knownTruthiness(table, logicalLeft, ctx) : undefined;
      if (logicalRight >= 0 && known !== undefined &&
          (logicalOperator === "&&" || logicalOperator === "||")) {
        compoundRight = logicalOperator === "&&"
          ? (known ? logicalRight : logicalLeft)
          : (known ? logicalLeft : logicalRight);
      }
    }
    const stringAdditionOperand = operator === "+=" && isStringValue(table, compoundRight, ctx);
    const rightText = astText(table, right);
    const logicalOperator = operatorText(table, right) ||
      (rightText.includes("&&") ? "&&" : rightText.includes("||") ? "||" : "");
    const logicalLeft = table.firstChildren[right];
    const unresolvedLogicalOperand = operator === "+=" &&
      table.kinds[right] === SyntaxKind.BinaryExpression &&
      (logicalOperator === "&&" || logicalOperator === "||") &&
      (logicalLeft < 0 || knownTruthiness(table, logicalLeft, ctx) === undefined);

    // Keep the resolved receiver alive while lowering the RHS, which may use
    // either scratch register. The result is held in r11 and the receiver is
    // restored to r10 for the final store.
    pushReg(access.base, ctx);
    if (operator === "=") {
      if (!callbacks.evaluate(11, table, ctx, right)) { popReg(10, ctx); return false; }
    } else {
      loadElem(11, access.base, access.offset, 8, false, ctx);
      if (!callbacks.applyCompound(11, operator, table, compoundRight, ctx)) { popReg(10, ctx); return false; }
    }
    popReg(10, ctx);
    storeElem(10, access.offset, 11, 8, ctx);
    ctx.objectPropValues[access.slot] = undefined;
    ctx.objectPropObjectIds[access.slot] = assignedLayout;
    // Compound assignment updates the existing value; its result type is
    // not necessarily the RHS type. In particular, string += identifier is
    // still a string even though the RHS AST node is only an Identifier.
    ctx.objectPropValueTypes[access.slot] = operator !== "="
      ? unresolvedLogicalOperand ? PROP_UNKNOWN
      : stringAdditionOperand ? PROP_STRING
      : operator === "+=" && previousType === PROP_STRING ? PROP_STRING
      : operator === "+=" && (previousType === PROP_BOOLEAN || previousType === PROP_UNKNOWN) &&
        numericAdditionOperand ? PROP_NUMBER
      : operator === "+=" && previousType === PROP_NUMBER && numericAdditionOperand ? PROP_NUMBER
      : operator !== "+=" ? PROP_NUMBER : PROP_UNKNOWN
      : assignedLayout >= 0 ? PROP_OBJECT
      : kind === SyntaxKind.NumericLiteral ? PROP_NUMBER
      : kind === SyntaxKind.StringLiteral || kind === SyntaxKind.NoSubstitutionTemplateLiteral ? PROP_STRING
      : kind === SyntaxKind.TrueKeyword || kind === SyntaxKind.FalseKeyword ? PROP_BOOLEAN : PROP_UNKNOWN;
    return true;
  }
  if (table.kinds[left] !== SyntaxKind.Identifier) return false;
  return assignTableIdentifierValue(table, left, right, operator, ctx, callbacks);
}
