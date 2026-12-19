import { expect, test } from "bun:test";
import { mkdirSync, rmSync } from "fs";
import * as ts from "typescript";
import * as codegen from "../../node_modules/codegen";
import { buildWithCodegen } from "../../stage0/compat";
import { typeScriptAstTable } from "../../stage0/compat/typescript";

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

test("Stage0 TypeScript frontend uses node_modules/codegen for multi-module lowering", async () => {
  const root = `/tmp/onde-stage0-compat-${Bun.nanoseconds()}`;
  const entry = `${root}/entry.ts`;
  const dependency = `${root}/math.ts`;
  const output = `${root}/program`;
  mkdirSync(root, { recursive: true });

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
