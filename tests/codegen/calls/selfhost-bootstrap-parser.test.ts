import { expect, test } from "bun:test";
import { createSourceFile, ScriptTarget } from "typescript";
import { pluginCall } from "../../../src/codegen/source-plugin-calls";
import { createContext } from "../../../src/codegen/context";
import { SyntaxKind } from "../../../src/parser/syntax";
import { typeScriptAstTable } from "../../../src/parser/typescript";

for (const name of ["parseTypeScriptSource", "typeScriptAstTable"]) {
  test(`selfhost erases bootstrap-only ${name} parser calls`, () => {
    const file = createSourceFile(
      "bootstrap-parser-call.ts",
      `${name}(parsed);`,
      ScriptTarget.Latest,
      true,
    );
    const table = typeScriptAstTable(file);
    const call = table.kinds.findIndex((kind) => kind === SyntaxKind.CallExpression);
    const callee = table.firstChildren[call];
    const ctx = createContext();
    ctx.deferPluginErrors = true;

    expect(pluginCall(0, table, callee, ctx, false, () => false, () => -1)).toBe(true);
    expect(Array.from(ctx.warnings)).toEqual([]);
    expect(ctx.instructs.length).toBeGreaterThan(0);
  });
}

test("bootstrap parser calls are not erased outside selfhost mode", () => {
  const file = createSourceFile(
    "ordinary-parser-call.ts",
    "typeScriptAstTable(parsed);",
    ScriptTarget.Latest,
    true,
  );
  const table = typeScriptAstTable(file);
  const call = table.kinds.findIndex((kind) => kind === SyntaxKind.CallExpression);
  const callee = table.firstChildren[call];
  const ctx = createContext();

  expect(pluginCall(0, table, callee, ctx, false, () => false, () => -1)).toBe(false);
  expect(ctx.warnings).toContain('plugin function "typeScriptAstTable" is not registered as an import');
});
