import { expect, test } from "bun:test";
import { createContext } from "../../node_modules/codegen/context";
import { applyExpressionBinaryOperation } from "../../node_modules/codegen/eval-expression-arithmetic";
import { BIN_MUL } from "../../node_modules/codegen/ops";

test("wide signed-digit multiplies emit only MOV, SHL and ADD or SUB with distinct registers", () => {
  for (const dest of [0, 10, 11]) {
    for (const delta of [-1, 1]) {
      const ctx = createContext();
      const rhs = { reg: -1, imm: 2 ** 32 + delta };
      expect(applyExpressionBinaryOperation(dest, BIN_MUL, rhs, ctx)).toBe(true);
      const code = ctx.instructs;
      expect(code.length).toBe(10);
      expect(code.getUint8(1)).toBe(0x89);
      expect(code.getUint8(2) & 7).toBe(dest === 10 ? 3 : 2);
      expect(code.getUint8(4)).toBe(0xc1);
      expect(code.getUint8(6)).toBe(32);
      expect(code.getUint8(8)).toBe(delta < 0 ? 0x29 : 0x01);
      expect(code.getUint8(9) & 7).toBe(dest & 7);
    }
  }
});
