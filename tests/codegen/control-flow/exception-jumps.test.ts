import { expect, test } from "bun:test";
import { createContext } from "../../../node_modules/codegen/context";
import { checkpointContext, restoreContext } from "../../../node_modules/codegen/checkpoint";
import {
  appendExceptionJump, closeExceptionJumpScope, pushExceptionJumpScope,
} from "../../../node_modules/codegen/exception-jumps";
import { createParseContext } from "../../../node_modules/parser/parse";
import { toBytes } from "../../harness";
import { jmp } from "../../../node_modules/codegen/control-flow";

test("nested exception jump scopes keep contiguous flat ranges and finalizer depths", () => {
  const ctx = createContext();
  ctx.finallyStack.push(12);
  pushExceptionJumpScope(ctx);
  const outer = jmp(ctx);
  appendExceptionJump(outer, ctx);
  ctx.finallyStack.push(26);
  pushExceptionJumpScope(ctx);
  const inner = jmp(ctx);
  appendExceptionJump(inner, ctx);

  expect(ctx.exceptionJumpStarts).toEqual([0, 1]);
  expect(ctx.exceptionJumpCounts).toEqual([1, 1]);
  expect(ctx.exceptionJumpValues).toEqual([outer, inner]);
  expect(ctx.exceptionFinallyDepths).toEqual([1, 2]);

  closeExceptionJumpScope(ctx.instructs.length, ctx);
  expect(ctx.exceptionJumpStarts).toEqual([0]);
  expect(ctx.exceptionJumpCounts).toEqual([1]);
  expect(ctx.exceptionJumpValues).toEqual([outer]);
  expect(ctx.exceptionFinallyDepths).toEqual([1]);

  closeExceptionJumpScope(ctx.instructs.length, ctx);
  expect(ctx.exceptionJumpStarts).toEqual([]);
  expect(ctx.exceptionJumpCounts).toEqual([]);
  expect(ctx.exceptionJumpValues).toEqual([]);
  expect(ctx.exceptionFinallyDepths).toEqual([]);
});

test("exception jump checkpoints clone each flat column", () => {
  const ctx = createContext();
  const parser = createParseContext(toBytes("finally {}"));
  ctx.finallyStack.push(8);
  ctx.finallyParsers.push(parser);
  pushExceptionJumpScope(ctx);
  const first = jmp(ctx);
  appendExceptionJump(first, ctx);
  const snapshot = checkpointContext(ctx);
  ctx.finallyStack.pop();
  ctx.finallyParsers.pop();
  ctx.exceptionJumpStarts[0] = 9;
  ctx.exceptionJumpCounts[0] = 9;
  ctx.exceptionJumpValues[0] = 9;
  ctx.exceptionFinallyDepths[0] = 9;

  restoreContext(ctx, snapshot);
  expect(ctx.finallyStack).toEqual([8]);
  expect(ctx.finallyParsers[0]).toBe(parser);
  expect(ctx.exceptionJumpStarts).toEqual([0]);
  expect(ctx.exceptionJumpCounts).toEqual([1]);
  expect(ctx.exceptionJumpValues).toEqual([first]);
  expect(ctx.exceptionFinallyDepths).toEqual([1]);
  closeExceptionJumpScope(ctx.instructs.length, ctx);
});
