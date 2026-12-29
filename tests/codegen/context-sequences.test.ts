import { expect, test } from "bun:test";
import { compile } from "../harness";

test("CompilerContext exception jump sequence supports push", () => {
  const ctx = compile(`
    function appendHandler(ctx: CompilerContext, handlerJumps) {
      ctx.exceptionJumps.push(handlerJumps);
    }
  `);

  expect(Array.from(ctx.warnings)).toEqual([]);
  expect(ctx.instructs.length).toBeGreaterThan(0);
});

test("indexed CompilerContext exception jump sequence supports push", () => {
  const ctx = compile(`
    function appendJump(ctx: CompilerContext, handlerIndex, jump) {
      ctx.exceptionJumps[handlerIndex].push(jump);
    }
  `);

  expect(Array.from(ctx.warnings)).toEqual([]);
  expect(ctx.instructs.length).toBeGreaterThan(0);
});

test("CompilerContext finally stack supports push and pop", () => {
  const ctx = compile(`
    function updateFinallyStack(ctx: CompilerContext, frame) {
      ctx.finallyStack.push(frame);
      return ctx.finallyStack.pop();
    }
  `);

  expect(Array.from(ctx.warnings)).toEqual([]);
  expect(ctx.instructs.length).toBeGreaterThan(0);
});

test("indexed CompilerContext exception jump sequence supports ctx after earlier parameters", () => {
  const ctx = compile(`
    function appendJump(handlerIndex, ctx: CompilerContext, jump) {
      ctx.exceptionJumps[handlerIndex].push(jump);
    }
  `);

  expect(Array.from(ctx.warnings)).toEqual([]);
  expect(ctx.instructs.length).toBeGreaterThan(0);
});


test("CompilerContext parameter-layout state sequence uses word elements through local aliases", () => {
  const ctx = compile(`
    function readState(ctx: CompilerContext, index) {
      const states = ctx.funcParamLayoutStates;
      return states[index];
    }
  `);

  expect(Array.from(ctx.warnings)).toEqual([]);
  expect(ctx.instructs.length).toBeGreaterThan(0);
});

test("CompilerContext parameter-layout state sequence supports direct append", () => {
  const ctx = compile(`
    function appendState(ctx: CompilerContext, state) {
      ctx.funcParamLayoutStates.push(state);
    }
  `);

  expect(Array.from(ctx.warnings)).toEqual([]);
  expect(ctx.instructs.length).toBeGreaterThan(0);
});
