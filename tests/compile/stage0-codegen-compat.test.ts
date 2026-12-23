import { expect, test } from "bun:test";
import { mkdirSync, rmSync } from "fs";
import * as ts from "typescript";
import * as codegen from "../../node_modules/codegen";
import { buildWithCodegen } from "../../stage0/compat";
import { typeScriptAstTable, parserKind } from "../../stage0/compat/typescript";
import { SyntaxKind } from "../../node_modules/syntax";

function tempRoot(): string {
  const root = `/tmp/onde-stage0-compat-${Bun.nanoseconds()}`;
  mkdirSync(root, { recursive: true });
  return root;
}

test("Stage0 TypeScript adapter normalizes imports for node_modules/codegen", () => {
  const source = ts.createSourceFile(
    "entry.ts",
    `
      import type { Scalar } from "./types";
      import { add as sum } from "./math";
      const result: Scalar = sum(20, 22);
      console.log(result);
    `,
    ts.ScriptTarget.Latest,
    true,
    ts.ScriptKind.TS,
  );
  const table = typeScriptAstTable(source);

  expect(codegen.moduleImports(table)).toEqual(["./math"]);
});

test("Stage0 TypeScript frontend emits a runnable ELF through node_modules/codegen", async () => {
  const root = tempRoot();
  const entry = `${root}/entry.ts`;
  const output = `${root}/program`;

  try {
    await Bun.write(entry, 'console.log("stage0-codegen");');
    const ctx = buildWithCodegen(entry, output);
    expect(ctx.warningMessages).toEqual([]);

    const proc = Bun.spawn([output], { stdout: "pipe", stderr: "pipe" });
    const [stdout, stderr, exitCode] = await Promise.all([
      new Response(proc.stdout).text(),
      new Response(proc.stderr).text(),
      proc.exited,
    ]);
    expect(exitCode).toBe(0);
    expect(stdout).toBe("stage0-codegen\n");
    expect(stderr).toBe("");
  } finally {
    rmSync(root, { recursive: true, force: true });
  }
});

test("Stage0 TypeScript frontend links imported functions and patches their rel32 targets", async () => {
  const root = tempRoot();
  const entry = `${root}/entry.ts`;
  const dependency = `${root}/math.ts`;
  const output = `${root}/program`;

  try {
    await Bun.write(dependency, `
      export function add(left: number, right: number): number {
        return left + right;
      }
    `);
    await Bun.write(entry, `
      import type { Scalar } from "./types";
      import { add } from "./math";
      const result: Scalar = add(20, 22);
      if (result === 42) {
        console.log("42");
      } else {
        console.log("wrong result");
      }
    `);

    const ctx = buildWithCodegen(entry, output);
    expect(ctx.warningMessages).toEqual([]);
    expect(ctx.callOperands.length).toBe(1);
    expect(ctx.callFuncs.length).toBe(1);

    const operand = ctx.callOperands[0];
    const targetFunction = ctx.callFuncs[0];
    const bytes = ctx.instructs.buffer;
    expect(bytes[operand - 1]).toBe(0xe8);

    const displacement = bytes[operand] |
      (bytes[operand + 1] << 8) |
      (bytes[operand + 2] << 16) |
      (bytes[operand + 3] << 24);
    expect(operand + 4 + displacement).toBe(ctx.funcOffsets[targetFunction]);

    const proc = Bun.spawn([output], { stdout: "pipe", stderr: "pipe" });
    const [stdout, stderr, exitCode] = await Promise.all([
      new Response(proc.stdout).text(),
      new Response(proc.stderr).text(),
      proc.exited,
    ]);
    expect(exitCode).toBe(0);
    expect(stdout).toBe("42\n");
    expect(stderr).toBe("");
  } finally {
    rmSync(root, { recursive: true, force: true });
  }
});


test("Stage0 translates upstream node kinds before storing byte-sized AST tags", () => {
  const source = ts.createSourceFile("entry.ts", "function f() { let x = 0; x++; x--; }", ts.ScriptTarget.Latest, true);
  const table = typeScriptAstTable(source);
  expect(table.kinds).toBeInstanceOf(Uint8Array);
  expect(table.kinds[0]).toBe(SyntaxKind.SourceFile);
  for (const kind of [SyntaxKind.FunctionDeclaration, SyntaxKind.VariableDeclaration, SyntaxKind.PostfixIncrement, SyntaxKind.PostfixDecrement])
    expect(table.kinds.includes(kind)).toBe(true);
  expect(parserKind(ts.SyntaxKind.FunctionDeclaration)).toBe(SyntaxKind.FunctionDeclaration);
  expect(parserKind(ts.SyntaxKind.JsxElement)).toBe(SyntaxKind.Unknown);
});
