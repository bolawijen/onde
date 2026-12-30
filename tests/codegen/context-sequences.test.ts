import { expect, test } from "bun:test";
import { compile } from "../harness";

test("CompileContext exception jump starts column supports push", () => {
  const ctx = compile(`
    function appendHandler(ctx: CompileContext, start) {
      ctx.exceptionJumpStarts.push(start);
    }
  `);

  expect(Array.from(ctx.warnings)).toEqual([]);
  expect(ctx.instructs.length).toBeGreaterThan(0);
});

test("indexed CompileContext exception jump values column supports write", () => {
  const ctx = compile(`
    function appendJump(ctx: CompileContext, handlerIndex, jump) {
      ctx.exceptionJumpValues[handlerIndex] = jump;
    }
  `);

  expect(Array.from(ctx.warnings)).toEqual([]);
  expect(ctx.instructs.length).toBeGreaterThan(0);
});

test("CompileContext exception jump counts column supports push", () => {
  const ctx = compile(`
    function appendCount(ctx: CompileContext, count) {
      ctx.exceptionJumpCounts.push(count);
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

test("indexed CompileContext exception jump values supports ctx after earlier parameters", () => {
  const ctx = compile(`
    function appendJump(handlerIndex, ctx: CompileContext, jump) {
      ctx.exceptionJumpValues[handlerIndex] = jump;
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
