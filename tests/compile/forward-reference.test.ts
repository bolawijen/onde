import { expect, test } from "bun:test";
import { compileTemporarySource, removeTemporarySource } from "../support/compile-temporary";

test("selfhost patches and executes a call made before its function declaration", async () => {
  const result = await compileTemporarySource("if (later() !== 42) process.exit(1); function later() { return 42; }");
  try {
    expect(result.context.functionReferenceIdentifiers.every(id => id === -1)).toBe(true);
    expect(Bun.spawnSync([result.output]).exitCode).toBe(0);
  } finally { removeTemporarySource(result.directory); }
});

test("selfhost patches and executes a call to an earlier function declaration", async () => {
  const result = await compileTemporarySource("function ready() { return 7; } if (ready() !== 7) process.exit(1);");
  try {
    expect(result.context.functionReferenceIdentifiers.every(id => id === -1)).toBe(true);
    expect(Bun.spawnSync([result.output]).exitCode).toBe(0);
  } finally { removeTemporarySource(result.directory); }
});

test("selfhost rejects an unresolved global function reference", async () => {
  await expect(compileTemporarySource("missing();")).rejects.toThrow("unresolved function missing");
});

test("selfhost rejects duplicate global function declarations", async () => {
  await expect(compileTemporarySource("function same() {} function same() {}"))
    .rejects.toThrow("duplicate global function declaration");
});
