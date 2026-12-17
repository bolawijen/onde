import type * as ts from "typescript";
import { SyntaxKind } from "../parser/syntax";
import { identifierText } from "../parser/identifier";
import type { CompilerContext } from "./context";
import { readIntern, writeIntern, readNameArg } from "../name";
import {
  cmpJccFalse, cmp, jccFalse, jmp, loadByte, movImm, patchJump,
} from "./control-flow";
import { CMP_EQ } from "./ops";
import { bunArg, bunArgIndex } from "./call-arguments";

const CALL_CALL_R_RAX = 0;
const CALL_R_R10 = 10;
const CALL_R_R11 = 11;

// Lower the self-host CLI's small `['build', 'compile'].includes(Bun.argv[n])`
// check without allocating an array object. This intentionally accepts only
// literal strings and one argv operand so all bytes and branches are known.
function isSupportedArgvStringValues(values: any[]): boolean {
  for (let index = 0; index < values.length; index++) {
    const value = values[index];
    if (value.kind !== SyntaxKind.StringLiteral && value.kind !== SyntaxKind.NoSubstitutionTemplateLiteral)
      return false;
    if (value.text.includes("\0")) return false;
  }
  return true;
}

function emitArgvStringComparison(value: any, ctx: CompilerContext): number[] {
  const id = writeIntern(value.text, ctx);
  const missJumps: number[] = [];
  for (let i = 0; i <= ctx.internLengths[id]; i++) {
    loadByte(CALL_R_R11, CALL_R_R10, i, ctx);
    cmp({ reg: CALL_R_R11 }, {
      imm: i === ctx.internLengths[id] ? 0 : ctx.internPool.getUint8(ctx.internStarts[id] + i),
    }, ctx);
    missJumps.push(jccFalse(cmpJccFalse(CMP_EQ), ctx));
  }
  return missJumps;
}

function patchArgvStringMisses(missJumps: number[], ctx: CompilerContext): void {
  const nextValue = ctx.instructs.length;
  for (let index = 0; index < missJumps.length; index++)
    patchJump(missJumps[index], nextValue, ctx);
}

function emitArgvStringIncludesFallback(foundJumps: number[], ctx: CompilerContext): void {
  movImm(CALL_CALL_R_RAX, 0, ctx);
  const done = ctx.instructs.length;
  for (let index = 0; index < foundJumps.length; index++)
    patchJump(foundJumps[index], done, ctx);
}

function emitArgvStringIncludesValues(values: any[], ctx: CompilerContext): void {
  const foundJumps: number[] = [];
  for (let index = 0; index < values.length; index++) {
    const value = values[index];
    patchArgvStringMisses(emitArgvStringComparison(value, ctx), ctx);
    movImm(CALL_CALL_R_RAX, 1, ctx);
    foundJumps.push(jmp(ctx));
  }
  emitArgvStringIncludesFallback(foundJumps, ctx);
}

export function argvStringIncludes(callExpr: ts.CallExpression, ctx: CompilerContext): number | undefined {
  if (callExpr.arguments.length !== 1) return undefined;
  const values = ((callExpr.expression as ts.PropertyAccessExpression).expression as ts.ArrayLiteralExpression).elements;
  const argIndex = bunArgIndex(callExpr.arguments[0]);
  if (argIndex === undefined || !isSupportedArgvStringValues(values)) return undefined;
  bunArg(CALL_R_R10, argIndex, ctx);
  emitArgvStringIncludesValues(values, ctx);
  return CALL_CALL_R_RAX;
}

export function runtimeStringRegister(expr: ts.Expression, ctx: CompilerContext): number | undefined {
  const argvIndex = bunArgIndex(expr);
  if (argvIndex !== undefined) {
    bunArg(CALL_CALL_R_RAX, argvIndex, ctx);
    return CALL_CALL_R_RAX;
  }
  if (expr.kind === SyntaxKind.Identifier) {
    const name = identifierText(expr);
    const id = readIntern(name, ctx);
    if (id !== -1 && ctx.runtimeStringVars[id]) return readNameArg(name, ctx);
  }
  return undefined;
}
