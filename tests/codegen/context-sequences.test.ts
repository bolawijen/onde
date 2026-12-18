import { expect, test } from "bun:test";
import { compile } from "../../harness";

test("CompilerContext exception jump sequence supports push", () => {
  const ctx = compile(`
    function appendHandler(ctx, handlerJumps) {
      ctx.exceptionJumps.push(handlerJumps);
    }
  `);

  expect(Array.from(ctx.warnings)).toEqual([]);
  expect(ctx.instructs.length).toBeGreaterThan(0);
});

test("indexed CompilerContext exception jump sequence supports push", () => {
  const ctx = compile(`
    function appendJump(ctx, handlerIndex, jump) {
      ctx.exceptionJumps[handlerIndex].push(jump);
    }
  `);

  expect(Array.from(ctx.warnings)).toEqual([]);
  expect(ctx.instructs.length).toBeGreaterThan(0);
});
