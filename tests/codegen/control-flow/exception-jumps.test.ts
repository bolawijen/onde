import { expect, test } from "bun:test";
import { createContext } from "../../../node_modules/codegen/context";
import { checkpointContext, restoreContext } from "../../../node_modules/codegen/checkpoint";
import {
  appendExceptionJump, closeExceptionJumpScope, pushExceptionJumpScope,
} from "../../../node_modules/codegen/exception-jumps";
import { jmp } from "../../../node_modules/codegen/control-flow";

test("nested exception jump scopes keep contiguous flat ranges", () => {
  const ctx = createContext();
  pushExceptionJumpScope(ctx);
  const outer = jmp(ctx);
  appendExceptionJump(outer, ctx);
  pushExceptionJumpScope(ctx);
  const inner = jmp(ctx);
  appendExceptionJump(inner, ctx);

  closeExceptionJumpScope(ctx.instructs.length, ctx);
  expect(ctx.exceptionJumpStarts).toEqual([0]);
  expect(ctx.exceptionJumpCounts).toEqual([1]);
  expect(ctx.exceptionJumpValues).toEqual([outer]);
  expect(ctx.exceptionFinallyDepths).toEqual([0]);

  closeExceptionJumpScope(ctx.instructs.length, ctx);
  expect(ctx.exceptionJumpStarts).toEqual([]);
  expect(ctx.exceptionJumpCounts).toEqual([]);
  expect(ctx.exceptionJumpValues).toEqual([]);
  expect(ctx.exceptionFinallyDepths).toEqual([]);
});

test("exception jump checkpoints clone each flat column", () => {
  const ctx = createContext();
  pushExceptionJumpScope(ctx);
  const first = jmp(ctx);
  appendExceptionJump(first, ctx);
  const snapshot = checkpointContext(ctx);
  const second = jmp(ctx);
  appendExceptionJump(second, ctx);

  restoreContext(ctx, snapshot);
  expect(ctx.exceptionJumpStarts).toEqual([0]);
  expect(ctx.exceptionJumpCounts).toEqual([1]);
  expect(ctx.exceptionJumpValues).toEqual([first]);
  closeExceptionJumpScope(ctx.instructs.length, ctx);
});
