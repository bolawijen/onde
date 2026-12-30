import { expect, test } from "bun:test";
import { execFileSync } from "node:child_process";
import { mkdtempSync, rmSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { build } from "../../node_modules/compiler";

test("namespace import resolves a global typed-array constant", async () => {
  const directory = mkdtempSync(join(tmpdir(), "onde-namespace-constant-"));
  try {
    const entry = join(directory, "entry.ts");
    const output = join(directory, "program");
    writeFileSync(entry, [
      'import * as typed from "Uint8Array";',
      "process.exit(typed.BYTES_PER_ELEMENT === 1 ? 0 : 1);",
    ].join("\n"));
    await build(entry, output);
    expect(execFileSync(output, { encoding: "utf8" })).toBe("");
  } finally {
    rmSync(directory, { recursive: true, force: true });
  }
});
