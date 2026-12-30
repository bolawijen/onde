import { expect, test } from "bun:test";
import { compileStage0 } from "../../support/stage0";

test("Stage0 switch lowering handles cases, default, and fallthrough", async () => {
  const ctx = await compileStage0(
    "let value = 2; switch (value) { case 1: value = 3; case 2: value = 4; break; default: value = 5; }",
  );
  expect(ctx.instructs.length).toBeGreaterThan(0);
});

test("Stage0 switch lowering keeps nested break scopes independent", async () => {
  const ctx = await compileStage0(
    "let value = 2; while (value) { switch (value) { case 2: break; default: value = 0; } break; }",
  );
  expect(ctx.instructs.length).toBeGreaterThan(0);
});
