import { expect, test } from "bun:test";
import { createSourceFile, ScriptTarget, SyntaxKind as TsSyntaxKind } from "typescript";
import { bunArg, bunArgIndex, containsCall, containsDivMod } from "../../../src/codegen/calls";
import { createContext } from "../../../src/codegen/context";
import { generateModules } from "../../../src/codegen";
import { typeScriptAstTable } from "../../../src/parser/typescript";
import { ARG_REGISTER, readArgKind } from "../../../src/codegen/args";

test("Bun argument access exports and recognizes supported argv indexes", () => {
  const valid = createSourceFile("valid.ts", "Bun.argv[2];", ScriptTarget.Latest, true)
    .statements[0] as import("typescript").ExpressionStatement;
  expect(bunArgIndex(valid.expression)).toBe(2);
  expect(typeof bunArg).toBe("function");
});

test("Bun argument access rejects unsupported bases and indexes", () => {
  for (const source of ["Bun.argv[1];", "Bun.argv[2.5];", "process.argv[2];", "Bun.env[2];"]) {
    const statement = createSourceFile(source, source, ScriptTarget.Latest, true)
      .statements[0] as import("typescript").ExpressionStatement;
    expect(bunArgIndex(statement.expression)).toBeUndefined();
  }
});

test("call lowering scans structural AST children for nested div/mod operations", () => {
  const nested = createSourceFile(
    "nested.ts",
    "const value = left + (right / divisor);",
    ScriptTarget.Latest,
    true,
  );
  const initializer = (nested.statements[0] as import("typescript").VariableStatement)
    .declarationList.declarations[0].initializer!;
  expect(containsDivMod(initializer)).toBe(true);

  const plain = createSourceFile(
    "plain.ts",
    "const value = left + (right * factor);",
    ScriptTarget.Latest,
    true,
  );
  const plainInitializer = (plain.statements[0] as import("typescript").VariableStatement)
    .declarationList.declarations[0].initializer!;
  expect(containsDivMod(plainInitializer)).toBe(false);
});

test("division analysis accepts structural AST nodes without getChildren", () => {
  const synthetic = {
    kind: TsSyntaxKind.BinaryExpression,
    operatorToken: { kind: TsSyntaxKind.SlashToken },
    left: { kind: TsSyntaxKind.Identifier },
    right: { kind: TsSyntaxKind.Identifier },
  } as unknown as import("typescript").Node;
  expect(containsDivMod(synthetic)).toBe(true);
});

test("call analysis detects nested calls in structural AST nodes", () => {
  const synthetic = {
    kind: TsSyntaxKind.BinaryExpression,
    operatorToken: { kind: TsSyntaxKind.PlusToken },
    left: { kind: TsSyntaxKind.CallExpression },
    right: { kind: TsSyntaxKind.Identifier },
  } as unknown as import("typescript").Node;
  expect(containsCall(synthetic)).toBe(true);
});


test("source plugin calls lower conditional arguments into runtime registers", () => {
  const file = createSourceFile(
    "conditional-call.ts",
    "import { accept } from 'test'; const condition = true; accept(condition ? 1 : 2);",
    ScriptTarget.Latest,
    true,
  );
  const ctx = createContext();
  let argumentKind = -1;
  ctx.modules.push({
    specifier: "test",
    loader: "object",
    members: {
      accept(args: number, context: import("../../../src/codegen/context").CompilerContext) {
        argumentKind = readArgKind(args, 0, context);
      },
    },
  });
  generateModules(typeScriptAstTable(file), [], ctx);
  expect(ctx.warnings).toEqual([]);
  expect(argumentKind).toBe(ARG_REGISTER);
});


test("source call argument counting handles long sibling lists without recursion", () => {
  const count = 20_000;
  const source = `import { accept } from 'test'; accept(${Array(count).fill("1").join(",")});`;
  const file = createSourceFile("long-call.ts", source, ScriptTarget.Latest, true);
  const ctx = createContext();
  let receivedCount = -1;
  ctx.modules.push({
    specifier: "test",
    loader: "object",
    members: {
      accept(args: number, context: import("../../../src/codegen/context").CompilerContext) {
        receivedCount = context.callArgCounts[args] ?? -1;
      },
    },
  });
  generateModules(typeScriptAstTable(file), [], ctx);
  expect(receivedCount).toBe(count);
  expect(ctx.warnings).toEqual([]);
});
