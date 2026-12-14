import { expect, test } from "bun:test";
import { parseTypeScriptSource } from "../../src/parser/typescript";
import { generate, createContext } from "../../src/codegen";

test("TypeScript AST nodes stay on the TypeScript visitor path", () => {
  const source = parseTypeScriptSource(
    "bootstrap.ts",
    "function identity(value: number) { return value; }\nlet result = identity(42);",
  );
  const ctx = generate(source as never, createContext());

  expect(ctx.warnings).toEqual([]);
  expect(ctx.funcNames).toHaveLength(1);
  expect(ctx.callFuncs).toEqual([0]);
  expect(ctx.instructs.length).toBeGreaterThan(0);
});
