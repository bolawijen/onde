import { expect, test } from "bun:test";
import { execFileSync } from "node:child_process";
import { mkdtempSync, rmSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { build } from "../../node_modules/compiler";

async function run(files: Record<string, string>, source: string): Promise<string> {
  const dir = mkdtempSync(join(tmpdir(), "onde-default-import-"));
  try {
    for (const [name, content] of Object.entries(files)) writeFileSync(join(dir, name), content);
    const entry = join(dir, "entry.ts"), output = join(dir, "program");
    writeFileSync(entry, source);
    await build(entry, output);
    return execFileSync(output, { encoding: "utf8" });
  } finally {
    rmSync(dir, { recursive: true, force: true });
  }
}

test("default import resolves a registered global module namespace", async () => {
  const output = await run({}, [
    'import path from "path";',
    'const resolved = path.resolve("src", "index.ts");',
    'if (!resolved) process.exit(1);',
  ].join("\n"));
  expect(output).toBe("");
});

test("default import calls a source module default function", async () => {
  const output = await run({
    "math.ts": "export default function multiply(a: number, b: number) { return a * b; }",
  }, 'import multiply from "./math"; if (multiply(6, 7) !== 42) process.exit(1);');
  expect(output).toBe("");
});

test("default import follows a named default re-export", async () => {
  const output = await run({
    "middle.ts": 'export { default } from "./leaf";',
    "leaf.ts": "export default function answer() { return 42; }",
  }, 'import answer from "./middle"; if (answer() !== 42) process.exit(1);');
  expect(output).toBe("");
});
