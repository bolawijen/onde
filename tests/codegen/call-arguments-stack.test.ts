import { expect, test } from "bun:test";
import { bunArg } from "../../src/codegen/call-arguments";
import { createContext } from "../../src/codegen/context";
import { popReg, pushReg } from "../../src/codegen/control-flow";

test("Bun argv loads account for temporary top-level pushes", () => {
  const ctx = createContext();

  pushReg(0, ctx);
  expect(ctx.stackPointerOffset).toBe(8);

  bunArg(9, 2, ctx);
  expect(Array.from(ctx.instructs.buffer.slice(1, 6))).toEqual([
    0x4c, 0x8b, 0x5c, 0x24, 0x08,
  ]);

  popReg(0, ctx);
  expect(ctx.stackPointerOffset).toBe(0);
});

test("Bun argv loads use the stable frame pointer inside functions", () => {
  const ctx = createContext();
  ctx.localNames = [];

  pushReg(0, ctx);
  bunArg(9, 2, ctx);
  expect(Array.from(ctx.instructs.buffer.slice(1, 5))).toEqual([
    0x4c, 0x8b, 0x5d, 0x10,
  ]);

  popReg(0, ctx);
  expect(ctx.stackPointerOffset).toBe(0);
});
