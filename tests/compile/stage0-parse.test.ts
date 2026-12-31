import { expect, test } from "bun:test";
import { mkdtempSync, readFileSync, rmSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { createContext, configureBuildContext } from "../../node_modules/codegen/context";
import { parseModuleGraph } from "../../node_modules/compiler/modules";
import { finishBuild } from "../../node_modules/compiler/build-internals";
import { createParseContext } from "../../node_modules/parser/parse";
import { eat, peek } from "../../node_modules/parser/lexer";
import { SyntaxKind } from "../../node_modules/syntax";
import { readModule, readModuleSync } from "../../stage0/parse";

test("Stage0 tokens match the source byte cursor across trivia, Unicode, lookahead and rewinds", async () => {
  const dir = mkdtempSync(join(tmpdir(), "onde-tokens-"));
  try {
    const entry = join(dir, "main.ts");
    writeFileSync(entry, `/** 🌱 */ const n: number = 4; // α
      if (n >= 2) { console.log("🍡 café", n << 1); }`);
    const adapted = await readModule(entry);
    const byteCursor = createParseContext(adapted.source);
    for (let pass = 0; pass < 2; pass++) {
      byteCursor.index = adapted.index = 0;
      while (true) {
        const kind = eat(byteCursor);
        const before = adapted.index;
        expect(peek(adapted)).toBe(kind);
        expect(adapted.index).toBe(before);
        expect(eat(adapted)).toBe(kind);
        expect(adapted.tokenStart).toBe(byteCursor.tokenStart);
        expect(adapted.index).toBe(byteCursor.index);
        if (kind === SyntaxKind.EndOfFileToken) break;
      }
    }
    // A changed source byte cannot affect a kind supplied in the input columns.
    adapted.index = 0;
    const first = adapted.tokenStarts![0];
    adapted.source.buffer[first] = 0x3b;
    expect(eat(adapted)).toBe(SyntaxKind.ConstKeyword);
  } finally {
    rmSync(dir, { recursive: true, force: true });
  }
});

test("Stage0 and compiler parsing produce the same executable across a module graph", async () => {
  const dir = mkdtempSync(join(tmpdir(), "onde-stage0-"));
  try {
    const entry = join(dir, "main.ts");
    const helper = join(dir, "helper.ts");
    const out = join(dir, "seed");
    const compilerOutput = join(dir, "compiler");
    writeFileSync(helper, "function twice(n: number) { return n * 2; } export { twice as double };");
    writeFileSync(entry, `import { double as scale } from "./helper";
      let n: number = 0;
      for (let i = 0; i < 3; i++) { n += i; }
      let result = scale(2 + n);
      switch (result) {
        default: console.log("wrong"); break;
        case 10: console.log("🍡", result, scale(n)); break;
      }
    `);
    const paths: string[] = [];
    const compileCtx = createContext();
    configureBuildContext(compileCtx);
    await parseModuleGraph(entry, compileCtx, path => {
      paths.push(path);
      return readModuleSync(path);
    });
    finishBuild(compileCtx, out);
    const compilerContext = createContext();
    configureBuildContext(compilerContext);
    await parseModuleGraph(entry, compilerContext);
    finishBuild(compilerContext, compilerOutput);
    expect(paths).toEqual([entry, helper]);
    expect(readFileSync(out).equals(readFileSync(compilerOutput))).toBe(true);
    const run = Bun.spawnSync([out]);
    expect(run.exitCode).toBe(0);
    expect(run.stdout.toString()).toBe("🍡 10 6\n");
  } finally {
    rmSync(dir, { recursive: true, force: true });
  }
});

test("Stage0 reports syntax errors with the path and parser location", async () => {
  const dir = mkdtempSync(join(tmpdir(), "onde-parse-error-"));
  try {
    const path = join(dir, "broken.ts");
    writeFileSync(path, "const x = ;");
    await expect(readModule(path)).rejects.toThrow(path + ":1:11:");
  } finally {
    rmSync(dir, { recursive: true, force: true });
  }
});
