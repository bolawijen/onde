import type * as ts from "typescript";
import { SyntaxKind } from "../parser/syntax";
import { identifierText } from "../parser/identifier";
import type { AstTable } from "../parser/ast";
import { readIntern } from "../name";
import { astText } from "./ast-text";
import type { CompilerContext } from "./context";
import { loadElem, loadElemIndexed, movReg } from "./control-flow";
import { bunArg, bunArgIndex } from "./calls";
import { getBuffer, bufferSize, bufferSigned, evalString } from "./tables";
import { bufferLoad } from "./array";
import { stringChar } from "./string";
import { nameValueRegister } from "./eval-storage";
import { argvIndex } from "./eval-strings";

type TableEvaluator = (dest: number, table: AstTable, ctx: CompilerContext, index: number) => boolean;

export function tableElementAccess(
  dest: number, table: AstTable, index: number, ctx: CompilerContext, evaluate: TableEvaluator,
): boolean {
  const argumentIndex = argvIndex(table, index);
  if (argumentIndex !== undefined) {
    bunArg(dest, argumentIndex, ctx);
    return true;
  }

  const obj = table.firstChildren[index];
  const arg = table.nextSiblings[obj];
  if (table.kinds[obj] !== SyntaxKind.Identifier) return false;

  const buf = getBuffer(astText(table, obj), ctx);
  if (buf === -1) return false;

  const size = bufferSize(buf, ctx);
  const signed = bufferSigned(buf, ctx);
  const reg = nameValueRegister(buf, 8, ctx);
  if (reg === undefined) return false;

  if (table.kinds[arg] === SyntaxKind.NumericLiteral) {
    const slot = Number(astText(table, arg));
    loadElem(dest, reg, slot * size, size, signed, ctx);
    return true;
  }

  const idx = dest === 10 ? 11 : 10;
  const idxReg = table.kinds[arg] === SyntaxKind.Identifier
    ? nameValueRegister(readIntern(astText(table, arg), ctx), idx, ctx)
    : undefined;
  if (idxReg !== undefined) movReg(idx, idxReg, ctx);
  else if (!evaluate(idx, table, ctx, arg)) return false;
  loadElemIndexed(dest, reg, idx, size, signed, ctx);
  return true;
}

export function expressionElementAccess(dest: number, expression: ts.ElementAccessExpression, ctx: CompilerContext): boolean {
  const argumentIndex = bunArgIndex(expression);
  if (argumentIndex !== undefined) {
    bunArg(dest, argumentIndex, ctx);
    return true;
  }

  if (expression.expression.kind === SyntaxKind.Identifier) {
    const name = identifierText(expression.expression as ts.Identifier);
    const buffer = getBuffer(name, ctx);
    if (buffer !== -1) return bufferLoad(dest, name, expression.argumentExpression, buffer, ctx);
  }

  const value = evalString(expression.expression, ctx);
  return value !== null && stringChar(dest, value, expression.argumentExpression, ctx);
}
