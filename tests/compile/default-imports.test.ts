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
  const dir = mkdtempSync(join(tmpdir(), "onde-default-global-"));
  try {
    const entry = join(dir, "entry.ts"), output = join(dir, "program");
    writeFileSync(entry, 'import path from "path"; const resolved = path.resolve("src", "index.ts");');
    const context = await build(entry, output);
    expect(context.warnings.size).toBe(0);
    expect(context.instructs.length).toBeGreaterThan(0);
  } finally {
    rmSync(dir, { recursive: true, force: true });
  }
});

test("default import calls a source module default function", async () => {
  const output = await run({
    "math.ts": "export default function multiply(a: number, b: number) { return a * b; }",
  }, 'import multiply from "./math"; if (multiply(6, 7) !== 42) process.exit(1);');
  expect(output).toBe("");
});

test("default import calls an anonymous source module default function", async () => {
  const output = await run({
    "math.ts": "export default function(value: number) { return value + 1; }",
  }, 'import increment from "./math"; if (increment(41) !== 42) process.exit(1);');
  expect(output).toBe("");
});

test("default import resolves an identifier default export", async () => {
  const output = await run({
    "math.ts": [
      "function create(value: number) { return value + 1; }",
      "export default create;",
    ].join("\\n"),
  }, 'import increment from "./math"; if (increment(41) !== 42) process.exit(1);');
  expect(output).toBe("");
});

test("default re-export follows a local identifier default export", async () => {
  const output = await run({
    "middle.ts": 'export { default } from "./leaf";',
    "leaf.ts": [
      "function answer() { return 42; }",
      "export default answer;",
    ].join("\\n"),
  }, 'import answer from "./middle"; if (answer() !== 42) process.exit(1);');
  expect(output).toBe("");
});

test("default import follows a named default re-export", async () => {
  const output = await run({
    "middle.ts": 'export { default } from "./leaf";',
    "leaf.ts": "export default function answer() { return 42; }",
  }, 'import answer from "./middle"; if (answer() !== 42) process.exit(1);');
  expect(output).toBe("");
});
