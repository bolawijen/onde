import { expect, test } from "bun:test";
import { compileTemporarySource, removeTemporarySource } from "../support/compile-temporary";

test("selfhost concatenates a runtime integer onto a string", async () => {
  const result = await compileTemporarySource(
    'function format(value: number) { return "byte " + value; } if (format(4) !== "byte 4") process.exit(1);',
  );
  try { expect(Bun.spawnSync([result.output]).exitCode).toBe(0); }
  finally { removeTemporarySource(result.directory); }
});
