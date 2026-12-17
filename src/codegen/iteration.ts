import type * as ts from "typescript";
import { SyntaxKind } from "../parser/syntax";
import { identifierText } from "../parser/identifier";
import type { CompilerContext } from "./context";
import { readIntern, writeIntern, readNameLocation, writeNameLocation } from "../name";
import { loadNameLocation, storeNameLocation } from "./local-storage";
import { movImm, movReg } from "./control-flow";
import { evalString } from "./tables";
import { writeU32 } from "./args";

// ─── for..of / for..in ───────────────────────────────────────────────────
// Values bound to the loop variable when unrolling an iteration.
export type IterationValue = { str: string } | { imm: number } | { reg: number };

export function loopVarName(init: ts.ForInitializer): string | undefined {
  if (init.kind === SyntaxKind.VariableDeclarationList) {
    const decls = (init as ts.VariableDeclarationList).declarations;
    if (decls.length !== 1 || decls[0].name.kind !== SyntaxKind.Identifier) return undefined;
    return identifierText(decls[0].name as ts.Identifier);
  }
  if (init.kind === SyntaxKind.Identifier) return identifierText(init as ts.Identifier);
  return undefined;
}

// Resolve a single expression to a value that can be bound to the loop variable.
function resolveValue(expr: ts.Expression, ctx: CompilerContext): IterationValue | undefined {
  const str = evalString(expr, ctx);
  if (str !== null) return { str };

  switch (expr.kind) {
    case SyntaxKind.NumericLiteral:
      return { imm: Number((expr as ts.NumericLiteral).text) };

    case SyntaxKind.PrefixUnaryExpression: {
      const ue = expr as ts.PrefixUnaryExpression;
      if (ue.operator === SyntaxKind.MinusToken && ue.operand.kind === SyntaxKind.NumericLiteral)
        return { imm: -Number((ue.operand as ts.NumericLiteral).text) };
      return undefined;
    }

    case SyntaxKind.Identifier: {
      const location = readNameLocation(readIntern(identifierText(expr as ts.Identifier), ctx), ctx);
      if (!location) return undefined;
      if (location.kind === "global" && location.register !== undefined) return { reg: location.register };
      loadNameLocation(10, location, ctx.functionFrame ?? undefined, ctx);
      return { reg: 10 };
    }
  }
  return undefined;
}

// `for..of` iterates array elements, or the characters of a string.
export function resolveValues(expr: ts.Expression, ctx: CompilerContext): IterationValue[] | undefined {
  if (expr.kind === SyntaxKind.ArrayLiteralExpression) {
    const out: IterationValue[] = [];
    const elements = (expr as ts.ArrayLiteralExpression).elements;
    for (let index = 0; index < elements.length; index++) {
      const v = resolveValue(elements[index], ctx);
      if (!v) return undefined;
      out[out.length] = v;
    }
    return out;
  }

  const str = evalString(expr, ctx);
  if (str !== null) {
    const out: IterationValue[] = [];
    for (let index = 0; index < str.length; index++) {
      let character = str[index];
      const first = character.charCodeAt(0);
      if (first >= 0xd800 && first <= 0xdbff && index + 1 < str.length) {
        const second = str.charCodeAt(index + 1);
        if (second >= 0xdc00 && second <= 0xdfff) character += str[++index];
      }
      out.push({ str: character });
    }
    return out;
  }
  return undefined;
}

// `for..in` iterates object keys, or an array's index keys.
export function resolveKeys(expr: ts.Expression): string[] | undefined {
  if (expr.kind === SyntaxKind.ArrayLiteralExpression) {
    const elements = (expr as ts.ArrayLiteralExpression).elements;
    const keys: string[] = [];
    for (let index = 0; index < elements.length; index++) keys.push(String(index));
    return keys;
  }

  if (expr.kind === SyntaxKind.ObjectLiteralExpression) {
    const keys: string[] = [];
    const properties = (expr as ts.ObjectLiteralExpression).properties;
    for (let index = 0; index < properties.length; index++) {
      const prop = properties[index];
      const name = (prop as ts.PropertyAssignment | ts.ShorthandPropertyAssignment).name;
      if (!name) return undefined;
      if (name.kind === SyntaxKind.Identifier ||
          name.kind === SyntaxKind.StringLiteral ||
          name.kind === SyntaxKind.NumericLiteral)
        keys.push((name as ts.Identifier | ts.StringLiteral | ts.NumericLiteral).text);
      else
        return undefined; // computed key
    }
    return keys;
  }
  return undefined;
}

// Bind an unrolled iteration value to the loop variable.
export function bindIteration(name: string, value: IterationValue, ctx: CompilerContext): void {
  if ("str" in value) {
    writeU32(ctx.stringVals, writeIntern(name, ctx), writeIntern(value.str, ctx) + 1);
    return;
  }
  const location = writeNameLocation(writeIntern(name, ctx), ctx);
  if (!location) return;
  const reg = location.kind === "global" && location.register !== undefined ? location.register : 10;
  if ("imm" in value) movImm(reg, value.imm, ctx);
  else if (value.reg !== reg) movReg(reg, value.reg, ctx);
  if (location.kind === "local" || location.register === undefined)
    storeNameLocation(location, reg, ctx.functionFrame ?? undefined, ctx);
}
