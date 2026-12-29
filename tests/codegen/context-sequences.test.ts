import { expect, test } from "bun:test";
import { compile } from "../harness";

test("CompileContext exception jump sequence supports push", () => {
  const ctx = compile(`
    function appendHandler(ctx: CompileContext, handlerJumps) {
      ctx.exceptionJumps.push(handlerJumps);
    }
  `);

  expect(Array.from(ctx.warnings)).toEqual([]);
  expect(ctx.instructs.length).toBeGreaterThan(0);
});

test("indexed CompileContext exception jump sequence supports push", () => {
  const ctx = compile(`
    function appendJump(ctx: CompileContext, handlerIndex, jump) {
      ctx.exceptionJumps[handlerIndex].push(jump);
    }
  `);

  expect(Array.from(ctx.warnings)).toEqual([]);
  expect(ctx.instructs.length).toBeGreaterThan(0);
});

test("CompileContext finally stack supports push and pop", () => {
  const ctx = compile(`
    function updateFinallyStack(ctx: CompileContext, frame) {
      ctx.finallyStack.push(frame);
      return ctx.finallyStack.pop();
    }
  `);

  expect(Array.from(ctx.warnings)).toEqual([]);
  expect(ctx.instructs.length).toBeGreaterThan(0);
});

test("indexed CompileContext exception jump sequence supports ctx after earlier parameters", () => {
  const ctx = compile(`
    function appendJump(handlerIndex, ctx: CompileContext, jump) {
      ctx.exceptionJumps[handlerIndex].push(jump);
    }
  `);

  expect(Array.from(ctx.warnings)).toEqual([]);
  expect(ctx.instructs.length).toBeGreaterThan(0);
});


test("CompileContext parameter-layout state sequence uses word elements through local aliases", () => {
  const ctx = compile(`
    function readState(ctx: CompileContext, index) {
      const states = ctx.funcParamLayoutStates;
      return states[index];
    }
  `);

  expect(Array.from(ctx.warnings)).toEqual([]);
  expect(ctx.instructs.length).toBeGreaterThan(0);
});

test("CompileContext parameter-layout state sequence supports direct append", () => {
  const ctx = compile(`
    function appendState(ctx: CompileContext, state) {
      ctx.funcParamLayoutStates.push(state);
    }
  `);

  expect(Array.from(ctx.warnings)).toEqual([]);
  expect(ctx.instructs.length).toBeGreaterThan(0);
});

test("CompileContext indexed array reads return scalar values", () => {
  const ctx = compile(`
    function readStart(ctx: CompileContext, index) {
      return ctx.namespaceImportStarts[index];
    }
  `);

  expect(Array.from(ctx.warnings)).toEqual([]);
  expect(ctx.instructs.length).toBeGreaterThan(0);
});
