import { expect, test } from "bun:test";
import { mkdtempSync, rmSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { compile } from "../harness";
import { getBuffer } from "../../node_modules/codegen/tables";
import { configureBuildContext, createContext } from "../../node_modules/codegen/context";
import { parseModuleGraph } from "../../node_modules/compiler/modules";
import { moduleDefinitions } from "../../node_modules/global/index";
import { loadModules } from "../../node_modules/compiler/plugin";

const globalModules = loadModules(moduleDefinitions);

test("new TextEncoder().encode lowers through the TextEncoder plugin", () => {
  const ctx = compile(
    "const source = Bun.argv[2]; " +
    "const encoded = new TextEncoder().encode(source); " +
    "const length = encoded.length; " +
    "const first = encoded[0];",
  );
  expect(Array.from(ctx.warnings)).toEqual([]);
  const id = getBuffer("encoded", ctx);
  expect(id).toBeGreaterThanOrEqual(0);
  expect(ctx.bufferSizes[id]).toBe(1);
  expect(ctx.arrayVars[id]).toBe(1);
  expect(ctx.bufferSigned[id]).toBe(0);
  expect(ctx.bufferLengths[id]).toBe(0);
  expect(Array.from(ctx.warnings)).toEqual([]);
});

test("TextEncoder plugin accepts string literals", () => {
  const ctx = compile('const encoded = new TextEncoder().encode("hello"); const first = encoded[0];');
  expect(Array.from(ctx.warnings)).toEqual([]);
  const id = getBuffer("encoded", ctx);
  expect(id).toBeGreaterThanOrEqual(0);
  expect(ctx.bufferSizes[id]).toBe(1);
  expect(Array.from(ctx.warnings)).toEqual([]);
});

test("TextEncoder plugin accepts a string returned from an imported function", async () => {
  const root = mkdtempSync(join(tmpdir(), "onde-text-encoder-"));
  try {
    const entryPath = join(root, "entry.ts");
    writeFileSync(
      entryPath,
      'import { read } from "./text-source"; const encoded = new TextEncoder().encode(read()); const first = encoded[0];',
    );
    writeFileSync(join(root, "text-source.ts"), 'export function read(): string { return "hello"; }');

    const result = createContext();
    result.modules = globalModules;
    configureBuildContext(result);
    await parseModuleGraph(entryPath, result);

    expect(Array.from(result.warnings)).toEqual([]);
    const id = getBuffer("encoded", result);
    expect(id).toBeGreaterThanOrEqual(0);
    expect(result.bufferSizes[id]).toBe(1);
  } finally {
    rmSync(root, { recursive: true, force: true });
  }
});
