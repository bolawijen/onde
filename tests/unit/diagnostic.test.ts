import { expect, test } from "bun:test";
import { createContext } from "../../src/codegen/context";
import { assertNoUnsupported } from "../../src/diagnostic";

test("selfhost diagnostics include the unsupported lowering details", () => {
  const ctx = createContext();
  ctx.warnings.push("src/a.ts:1:2: warning: unsupported expression (CallExpression)");

  expect(() => assertNoUnsupported(ctx)).toThrow(
    "selfhost lowering reached 1 unsupported construct(s)\n" +
    "1. src/a.ts:1:2: warning: unsupported expression (CallExpression)",
  );
});

test("selfhost diagnostics cap the detail list without hiding the total", () => {
  const ctx = createContext();
  for (let i = 0; i < 25; i++) ctx.warnings.push(`unsupported #${i + 1}`);

  let message = "";
  try {
    assertNoUnsupported(ctx);
  } catch (error) {
    message = error instanceof Error ? error.message : String(error);
  }
  expect(message).toContain("selfhost lowering reached 25 unsupported construct(s)");
  expect(message).toContain("20. unsupported #20");
  expect(message).toContain("... and 5 more");
  expect(message).not.toContain("unsupported #21");
});

test("selfhost diagnostic gate accepts a clean lowering context", () => {
  expect(() => assertNoUnsupported(createContext())).not.toThrow();
});
