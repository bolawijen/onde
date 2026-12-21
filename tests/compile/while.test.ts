import { expect, test } from "bun:test";
import { compile } from "../harness";

function bytes(ctx: ReturnType<typeof compile>): number[] {
  return Array.from({ length: ctx.instructs.length }, (_, index) => ctx.instructs.getUint8(index));
}

test("while compiles a comparison, body, and backward branch", () => {
  const ctx = compile("let i = 0; while (i < 3) { i++; }");
  const code = bytes(ctx);
  const backEdge = code.findIndex((value, index) => value === 0xe9 && index + 4 < code.length &&
    (code[index + 1] | code[index + 2] << 8 | code[index + 3] << 16 | code[index + 4] << 24) < 0);

  expect(Array.from(ctx.warnings).some((warning) => warning.includes("WhileStatement"))).toBe(false);
  expect(code.some((value, index) => value === 0x0f && code[index + 1] === 0x8d)).toBe(true);
  expect(backEdge).toBeGreaterThanOrEqual(0);
});

test("while patches break and continue to the correct loop points", () => {
  const ctx = compile("let i = 0; while (i < 3) { i++; if (i == 1) continue; if (i == 2) break; }");
  const code = bytes(ctx);

  expect(Array.from(ctx.warnings).some((warning) => warning.includes("WhileStatement"))).toBe(false);
  expect(code.filter((value) => value === 0xe9).length).toBeGreaterThanOrEqual(3);
});

test("while with an unsupported call condition reports a warning", () => {
  const ctx = compile("while (ready()) { break; }");

  expect(Array.from(ctx.warnings).some((warning) => warning.includes("WhileStatement condition"))).toBe(true);
});
