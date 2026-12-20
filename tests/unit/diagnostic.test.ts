import { expect, test } from "bun:test";
import { createContext } from "../../node_modules/codegen/context";
import { addWarning as addNativeWarning, assertBuildHasNoWarnings, assertCompleteLowering, recordWarning as recordNativeWarning, warnUnsupported, warningKey } from "../../node_modules/compiler/diagnostic";
import { addWarning, assertNoUnsupported, recordWarning } from "../../node_modules/compiler/diagnostic-utils";
import { SyntaxKind } from "../../node_modules/syntax";

test("compiler diagnostics include the unsupported lowering details", () => {
  const ctx = createContext();
  recordWarning(ctx, "src/a.ts:1:2: warning: unsupported expression at byte 1455 (CallExpression)");

  expect(() => assertNoUnsupported(ctx)).toThrow(
    "native lowering reported 1 unsupported construct(s)\n" +
    "1. src/a.ts:1:2: warning: unsupported expression (CallExpression)",
  );
});

test("compiler diagnostics cap the detail list without hiding the total", () => {
  const ctx = createContext();
  for (let i = 0; i < 25; i++) addWarning(ctx, `unsupported #${i + 1}`);

  let message = "";
  try {
    assertNoUnsupported(ctx);
  } catch (error) {
    message = error instanceof Error ? error.message : String(error);
  }
  expect(message).toContain("native lowering reported 25 unsupported construct(s)");
  expect(message).toContain("20. unsupported #20");
  expect(message).toContain("... and 5 more");
  expect(message).not.toContain("unsupported #21");
});

test("compiler bootstrap diagnostics report every unique warning in deterministic order", () => {
  const ctx = createContext();
  for (let i = 0; i < 25; i++)
    addWarning(ctx, `src/module-${i}.ts: source CallExpression at byte ${i * 100} cannot be lowered`);
  // A repeated rule at a second offset in the same file remains deduplicated.
  addWarning(ctx, "src/module-0.ts: source CallExpression at byte 9999 cannot be lowered");

  let message = "";
  try {
    assertCompleteLowering(ctx);
  } catch (error) {
    message = error instanceof Error ? error.message : String(error);
  }

  expect(message).toContain("native lowering reported 25 unsupported construct(s)");
  expect(message).toContain("1. src/module-0.ts: source CallExpression cannot be lowered");
  expect(message).toContain("25. src/module-24.ts: source CallExpression cannot be lowered");
  expect(message).not.toContain("... and");
  expect(message).not.toContain("byte");
  expect(message.indexOf("src/module-0.ts")).toBeLessThan(message.indexOf("src/module-1.ts"));
  expect(message.indexOf("src/module-1.ts")).toBeLessThan(message.indexOf("src/module-24.ts"));
});

test("compiler diagnostic gate accepts a clean lowering context", () => {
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

test("compiler diagnostics deduplicate repeated source locations within each file", () => {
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

  expect(message).toContain("native lowering reported 2 unsupported construct(s)");
  expect(message).toContain("src/a.ts:1:2: warning: unsupported expression (CallExpression)");
  expect(message).toContain("src/b.ts:1:2: warning: unsupported expression (CallExpression)");
  expect(message).not.toContain("byte");
  expect(message).not.toContain("src/a.ts:8:4");
});
test("deferred compiler diagnostics deduplicate by source file", () => {
  const ctx = createContext();
  ctx.deferPluginErrors = true;
  ctx.currentSourceFileName = "src/a.ts";

  recordWarning(ctx, "unsupported expression");
  addWarning(ctx, "unsupported expression");
  ctx.currentSourceFileName = "src/b.ts";
  recordWarning(ctx, "unsupported expression");

  expect(ctx.warnings.size).toBe(2);
  expect(Array.from(ctx.warnings)).toEqual([
    "src/a.ts: unsupported expression",
    "src/b.ts: unsupported expression",
  ]);
  expect(ctx.warningMessages).toEqual([
    "src/a.ts: unsupported expression",
    "src/b.ts: unsupported expression",
  ]);
});


test("native warning recording deduplicates by source file, syntax kind, and reason", () => {
  const ctx = createContext();
  const node = (fileName: string, line: number, character: number) => ({
    kind: SyntaxKind.CallExpression,
    getSourceFile: () => ({
      fileName,
      getLineAndCharacterOfPosition: () => ({ line, character }),
    }),
    getStart: () => 0,
  });

  warnUnsupported(node("src/a.ts", 0, 0), "CallExpression cannot be lowered", ctx);
  warnUnsupported(node("src/a.ts", 7, 4), "CallExpression cannot be lowered", ctx);
  warnUnsupported(node("src/b.ts", 0, 0), "CallExpression cannot be lowered", ctx);

  expect(ctx.warningMessages).toEqual([
    "src/a.ts:1:1: warning: CallExpression cannot be lowered (CallExpression)",
    "src/b.ts:1:1: warning: CallExpression cannot be lowered (CallExpression)",
  ]);
});


test("selfhost warning entry points preserve source-scoped deduplication", () => {
  const ctx = createContext();
  ctx.deferPluginErrors = true;
  ctx.currentSourceFileName = "src/a.ts";

  warnUnsupported({ kind: SyntaxKind.CallExpression }, "CallExpression cannot be lowered", ctx);
  ctx.warningKeys.clear();
  ctx.warnings.clear();
  ctx.warningMessages.length = 0;

  // These compatibility entry points are used by existing codegen paths.
  recordNativeWarning(ctx, "unsupported expression");
  addNativeWarning(ctx, "unsupported expression");
  ctx.currentSourceFileName = "src/b.ts";
  addNativeWarning(ctx, "unsupported expression");

  expect(ctx.warningMessages).toEqual([
    "src/a.ts: unsupported expression",
    "src/b.ts: unsupported expression",
  ]);
});


test("native warning keys use a lightweight stable identity", () => {
  const warning = "src/a.ts: warning: unsupported CallExpression at byte 12";
  expect(warningKey(warning)).toBe(warning);
  expect(warningKey(warning)).toBe(warningKey(warning));
});


test("native bootstrap gate prints every warning before failing", () => {
  const ctx = createContext();
  addNativeWarning(ctx, "first unsupported construct");
  addNativeWarning(ctx, "second unsupported construct");
  const originalError = console.error;
  const output: string[] = [];
  console.error = (...values: unknown[]) => {
    output.push(values.map(value => String(value)).join(" "));
  };
  try {
    expect(() => assertBuildHasNoWarnings(ctx)).toThrow(
      "native lowering reported unsupported constructs",
    );
  } finally {
    console.error = originalError;
  }

  expect(output).toEqual([
    "first unsupported construct",
    "second unsupported construct",
  ]);
});

test("native bootstrap gate accepts a clean lowering context", () => {
  expect(() => assertBuildHasNoWarnings(createContext())).not.toThrow();
});
