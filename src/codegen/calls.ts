import type * as ts from "typescript";
import { SyntaxKind } from "../parser/syntax";
import { identifierText } from "../parser/identifier";
import { resolveArgList } from "./call-argument-list";
import type { CompilerContext } from "./context";
import { namespaceFunction } from "./context";
export { sourceUserCall } from "./call-user";
import { readIntern } from "../name";
import {
  cmpJccFalse, addImm, addReg, call, cmp, cvtsi2sd, divMod, imulImm,
  imulReg, jccFalse, jmp, load, loadByte, loadByteIndexed, loadElem,
  loadElemIndexed, movImm, movFloatImm, movQRegFromXmm, movQXmmFromReg,
  movReg, neg, popReg, pushReg, storeElem, storeElemImm, storeElemIndexed,
  subImm, subReg, patchJump, ucomisd,
} from "./control-flow";
import type { Operand } from "./control-flow";
import { BinOp, CmpOp, binOpOf, cmpOpOf, compoundOpOf, swapCmp } from "./ops";
import { containsCall, containsDivMod } from "./call-analysis";
export { containsCall, containsDivMod } from "./call-analysis";
import {
  allocArray, allocBlob, allocObject, blobCall, dataAddr, stringAddr,
  getBlob, blobLength, blobType, bufferLength, bufferSigned,
  numericLiteral, objectPropertyOffset,
} from "./tables";
import { allocTypedArray } from "./bytes";
import { funcIndex, funcIndexById, funcIndexInSource, readNameArg } from "./functions";
import { pluginCall } from "./source-plugin-calls";
import { sourceCall as lowerSourceCall } from "./source-calls";
import { warnUnsupported } from "../diagnostic";
import { maxExpressions, maxTableExpressions } from "../plugins/math";
import { isIntegerExpression } from "./eval-integers";
import { cStringEndsWith, cStringIncludes, cStringStartsWith, stringEndsWith, stringIncludes } from "./string";
import type { AstTable } from "../parser/ast";
import { astText } from "./ast-text";
import { operatorText } from "../parser/ast";
import { tableTypeof, typeofExpression } from "./call-types";
import { resolveMember } from "../plugin";

type Exprter = (dest: number, expr: ts.Expression, ctx: CompilerContext) => boolean;
type TableExpressionEvaluator = (dest: number, table: AstTable, ctx: CompilerContext, index: number) => boolean;

const CALL_CALL_R_RAX = 0;

function resolveNamespaceFunction(table: AstTable, receiver: number, property: number, ctx: CompilerContext): number {
  const namespaceId = readIntern(astText(table, receiver), ctx);
  const memberId = readIntern(astText(table, property), ctx);
  return namespaceId === -1 || memberId === -1 ? -1 : namespaceFunction(namespaceId, memberId, ctx) ?? -1;
}


export function sourceCall(
  dest: number, table: AstTable, index: number, ctx: CompilerContext, statement = false,
  evaluate?: TableExpressionEvaluator,
): boolean {
  return lowerSourceCall(dest, table, index, ctx, statement, evaluate, resolveNamespaceFunction);
}


// Bun.argv includes the Bun executable and script path before user arguments.
// A source onde process has only its own executable at argv[0], so Bun.argv[n]
// for n >= 2 maps to the source process stack's argv[n - 1].
export { bunArg, bunArgIndex } from "./call-arguments";

import { argvStringIncludes } from "./call-argv-includes";

import { evalUserCall } from "./call-user-arguments";

export function callExpression(callExpr: ts.CallExpression, ctx: CompilerContext, expr: Exprter): number | undefined {
  const callee = callExpr.expression;

  if (callee.kind === SyntaxKind.PropertyAccessExpression) {
    const access = callee;
    if (access.expression.kind === SyntaxKind.Identifier &&
        identifierText(access.expression) === "Math" &&
        access.name.kind === SyntaxKind.Identifier && identifierText(access.name) === "max") {
      if (!resolveMember("Math", "max", ctx)) {
        warnUnsupported(callee, "API Math.max() is not implemented or its plugin is disabled", ctx);
        return undefined;
      }
      for (const arg of callExpr.arguments) {
        if (typeofExpression(arg, ctx) !== "number")
          throw new TypeError("Math.max arguments must be numeric expressions");
      }
      return maxExpressions(callExpr.arguments, ctx, expr, callExpression);
    }

  }

  // fn(...) where fn is declared in this file
  if (callee.kind === SyntaxKind.Identifier) {
    const fi = funcIndex(identifierText(callee), ctx);
    if (fi !== -1) return evalUserCall(callExpr, fi, ctx, expr);
  }

  if (callee.kind === SyntaxKind.PropertyAccessExpression) {
    const property = callee;
    if (property.name.kind === SyntaxKind.Identifier && identifierText(property.name) === "includes" &&
        property.expression.kind === SyntaxKind.ArrayLiteralExpression) {
      const result = argvStringIncludes(callExpr, ctx);
      if (result !== undefined) return result;
      warnUnsupported(callee, "Array.includes() requires a literal string array and Bun.argv[n]", ctx);
      return undefined;
    }
  }

  if (callee.kind === SyntaxKind.PropertyAccessExpression) {
    const property = callee;
    if (property.name.kind === SyntaxKind.Identifier &&
        (identifierText(property.name) === "endsWith" || identifierText(property.name) === "includes")) {
      const method = identifierText(property.name);
      if (callExpr.arguments.length !== 1) {
        warnUnsupported(callee, `String.${method}() currently requires exactly one argument`, ctx);
        return undefined;
      }
      const needle = evalString(callExpr.arguments[0], ctx);
      if (needle === null) {
        warnUnsupported(callee, `String.${method}() requires a compile-time string search value`, ctx);
        return undefined;
      }

      const folded = method === "endsWith"
        ? stringEndsWith(CALL_CALL_R_RAX, property.expression, callExpr.arguments[0], ctx)
        : stringIncludes(CALL_CALL_R_RAX, property.expression, callExpr.arguments[0], ctx);
      if (folded) return CALL_CALL_R_RAX;

      const receiver = runtimeStringRegister(property.expression, ctx);
      const lowered = receiver === undefined ? false : method === "endsWith"
        ? cStringEndsWith(CALL_CALL_R_RAX, receiver, needle, ctx)
        : cStringIncludes(CALL_CALL_R_RAX, receiver, needle, ctx);
      if (lowered) return CALL_CALL_R_RAX;
      warnUnsupported(callee, `String.${method}() receiver must be compile-time or runtime C string`, ctx);
      return undefined;
    }
  }

  const args = resolveArgList(callExpr, ctx, expr);
  if (callee.kind === SyntaxKind.PropertyAccessExpression) {
    const pa = callee;
    if (pa.expression.kind === SyntaxKind.Identifier) {
      const receiver = identifierText(pa.expression);
      const method = identifierText(pa.name);
      const blob = getBlob(receiver, ctx);
      if (blob !== -1) {
        const result = blobCall(receiver, method, ctx);
        if (result === undefined) warnUnsupported(callee, `Blob.${method}() is not implemented`, ctx);
        return result;
      }
    }
    if (pa.expression.kind !== SyntaxKind.Identifier) {
      warnUnsupported(callee, "method calls on computed expressions are not supported", ctx);
      return undefined;
    }
    const mod = identifierText(pa.expression);
    const method = identifierText(pa.name);
    const namespaceId = readIntern(mod, ctx);
    const memberId = readIntern(method, ctx);
    const linkedFunction = namespaceId === -1 || memberId === -1
      ? undefined
      : namespaceFunction(namespaceId, memberId, ctx);
    if (linkedFunction !== undefined) return evalUserCall(callExpr, linkedFunction, ctx, expr);
    const member = resolveMember(mod, method, ctx);
    if (!member) {
      warnUnsupported(callee, `API ${mod}.${method}() is not implemented or its plugin is disabled`, ctx);
      return undefined;
    }
    try {
      return member(args, ctx);
    } catch (error) {
      const reason = error instanceof Error ? error.message : String(error);
      warnUnsupported(callee, `API ${mod}.${method}() could not be lowered: ${reason}`, ctx);
      if (ctx.deferPluginErrors) {
        ctx.pluginErrors.push(`${mod}.${method}: ${reason}`);
        return undefined;
      }
      throw error;
    }
  }
  if (callee.kind === SyntaxKind.Identifier) {
    const name = identifierText(callee);
    const id = readIntern(name, ctx);
    if (id !== -1 && ctx.imports.includes(id)) {
      const builtin = ctx.builtins[id];
      if (builtin) {
        try {
          return builtin(args, ctx);
        } catch (error) {
          const reason = error instanceof Error ? error.message : String(error);
          warnUnsupported(callee, `API ${name}() could not be lowered: ${reason}`, ctx);
          if (ctx.deferPluginErrors) {
            ctx.pluginErrors.push(`${name}: ${reason}`);
            return undefined;
          }
          throw error;
        }
      }
    }
    warnUnsupported(callee, `function API ${name}() is not implemented or not imported`, ctx);
    return undefined;
  }
  warnUnsupported(callee, "this call target is not supported", ctx);
  return undefined;
}
