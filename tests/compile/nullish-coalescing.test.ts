import { expect, test } from "bun:test";
import { compileTemporarySource, removeTemporarySource } from "../support/compile-temporary";

test("selfhost uses the fallback for a null runtime argument", async () => {
  const result = await compileTemporarySource(
    "function fallback(value) { return value ?? 42; } if (fallback(null) !== 42) process.exit(1);",
  );
  try { expect(Bun.spawnSync([result.output]).exitCode).toBe(0); }
  finally { removeTemporarySource(result.directory); }
});

test("selfhost preserves numeric zero in nullish coalescing", async () => {
  const result = await compileTemporarySource(
    "function preserve(value: number) { return value ?? 42; } if (preserve(0) !== 0) process.exit(1);",
  );
  try { expect(Bun.spawnSync([result.output]).exitCode).toBe(0); }
  finally { removeTemporarySource(result.directory); }
});
