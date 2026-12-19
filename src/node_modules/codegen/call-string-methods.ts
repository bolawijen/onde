import type * as ts from "typescript";
import { identifierText } from "../parser/identifier";
import type { CompilerContext } from "./context";
import { evalString } from "./tables";
import { warnUnsupported } from "../diagnostic";
import {
  cStringEndsWith, cStringIncludes, cStringStartsWith, stringEndsWith, stringIncludes, stringStartsWith,
} from "./string";
import { runtimeStringRegister } from "./call-argv-includes";

const CALL_CALL_R_RAX = 0;

export function stringMethodCall(
  callExpr: ts.CallExpression,
  property: ts.PropertyAccessExpression,
  ctx: CompilerContext,
): number | undefined {
  const method = identifierText(property.name);
  if (callExpr.arguments.length !== 1) {
    warnUnsupported(property, `String.${method}() currently requires exactly one argument`, ctx);
    return undefined;
  }
  const needle = evalString(callExpr.arguments[0], ctx);
  if (needle === null) {
    warnUnsupported(property, `String.${method}() requires a compile-time string search value`, ctx);
    return undefined;
  }

  const folded = method === "startsWith"
    ? stringStartsWith(CALL_CALL_R_RAX, property.expression, callExpr.arguments[0], ctx)
    : method === "endsWith"
      ? stringEndsWith(CALL_CALL_R_RAX, property.expression, callExpr.arguments[0], ctx)
      : stringIncludes(CALL_CALL_R_RAX, property.expression, callExpr.arguments[0], ctx);
  if (folded) return CALL_CALL_R_RAX;

  const receiver = runtimeStringRegister(property.expression, ctx);
  const lowered = receiver === undefined ? false : method === "startsWith"
    ? cStringStartsWith(CALL_CALL_R_RAX, receiver, needle, ctx)
    : method === "endsWith"
      ? cStringEndsWith(CALL_CALL_R_RAX, receiver, needle, ctx)
      : cStringIncludes(CALL_CALL_R_RAX, receiver, needle, ctx);
  if (lowered) return CALL_CALL_R_RAX;
  warnUnsupported(property, `String.${method}() receiver must be compile-time or runtime C string`, ctx);
  return undefined;
}
