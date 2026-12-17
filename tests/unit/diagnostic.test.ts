import { expect, test } from "bun:test";
import { createContext } from "../../src/codegen/context";
import { addWarning, assertNoUnsupported, recordWarning } from "../../src/diagnostic";

test("selfhost diagnostics include the unsupported lowering details", () => {
  const ctx = createContext();
  recordWarning(ctx, "src/a.ts:1:2: warning: unsupported expression at byte 1455 (CallExpression)");

  expect(() => assertNoUnsupported(ctx)).toThrow(
    "selfhost lowering reached 1 unsupported construct(s)\n" +
    "1. src/a.ts:1:2: warning: unsupported expression (CallExpression)",
  );
});

test("selfhost diagnostics cap the detail list without hiding the total", () => {
  const ctx = createContext();
  for (let i = 0; i < 25; i++) addWarning(ctx, `unsupported #${i + 1}`);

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

test("unsupported diagnostics deduplicate by rule instead of source offset", () => {
  const ctx = createContext();
  addWarning(ctx, "src/plugin.ts: source CallExpression at byte 1593 cannot be lowered");
  addWarning(ctx, "src/plugin.ts: source CallExpression at byte 2846 cannot be lowered");
  addWarning(ctx, "src/syscall.ts: source CallExpression at byte 2846 cannot be lowered");

  expect(ctx.warnings.size).toBe(2);
  expect(Array.from(ctx.warnings).every((warning) => !warning.includes("byte"))).toBe(true);
  expect(Array.from(ctx.warnings)).toEqual([
    "src/plugin.ts: source CallExpression cannot be lowered",
    "src/syscall.ts: source CallExpression cannot be lowered",
  ]);
});

test("selfhost diagnostics deduplicate repeated source locations within each file", () => {
  const ctx = createContext();
  addWarning(ctx, "src/a.ts:1:2: warning: unsupported expression at byte 1455 (CallExpression)");
  recordWarning(ctx, "src/a.ts:8:4: warning: unsupported expression at byte 9821 (CallExpression)");
  recordWarning(ctx, "src/b.ts:1:2: warning: unsupported expression at byte 1455 (CallExpression)");

  let message = "";
  try {
    assertNoUnsupported(ctx);
  } catch (error) {
    message = error instanceof Error ? error.message : String(error);
  }

  expect(message).toContain("selfhost lowering reached 2 unsupported construct(s)");
  expect(message).toContain("src/a.ts:1:2: warning: unsupported expression (CallExpression)");
  expect(message).toContain("src/b.ts:1:2: warning: unsupported expression (CallExpression)");
  expect(message).not.toContain("byte");
  expect(message).not.toContain("src/a.ts:8:4");
});
