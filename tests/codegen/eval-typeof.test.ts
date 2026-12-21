import { expect, test } from "bun:test";
import { createContext, generate } from "../../node_modules/codegen";
import { parse } from "../harness";
import { tableTypeof } from "../../node_modules/codegen/call-types";
import { astInternId, astTextEquals } from "../../node_modules/codegen/ast-text";
import { SyntaxKind } from "../../node_modules/syntax";
import { resetTables } from "../../node_modules/codegen/tables";
import { moduleDefinitions } from "../../node_modules/global";
import { loadModules } from "../../node_modules/compiler/plugin";

const globalModules = loadModules(moduleDefinitions);

function internedText(ctx: ReturnType<typeof createContext>): string {
  return new TextDecoder().decode(
    ctx.internPool.buffer.subarray(0, ctx.internPool.length),
  );
}

test("typeof built-in identifiers classifies packed AST names without string decoding", () => {
  const ctx = createContext();
  generate(parse("const kind = typeof Bun;"), ctx);

  expect(Array.from(ctx.warnings)).toEqual([]);
  expect(internedText(ctx)).toContain("object");
});

test("typeof boolean module bindings preserves the boolean primitive type", () => {
  const ctx = createContext();
  generate(parse("const flag = true; const kind = typeof flag;"), ctx);

  expect(Array.from(ctx.warnings)).toEqual([]);
  expect(internedText(ctx)).toContain("boolean");
  expect(internedText(ctx)).not.toContain("number");
});

test("table typeof reads primitive annotations from packed function parameter spans", () => {
  const table = parse(
    "function inspect(value: number, flag: boolean, label: string, absent: undefined) {}",
  );
  const functionIndex = Array.from(table.kinds).findIndex(
    (kind) => kind === SyntaxKind.FunctionDeclaration,
  );
  expect(functionIndex).toBeGreaterThanOrEqual(0);

  const parameterNames = ["value", "flag", "label", "absent"].map((name) => {
    for (let index = 0; index < table.kinds.length; index++) {
      if (table.kinds[index] === SyntaxKind.Identifier && astTextEquals(table, index, name))
        return index;
    }
    return -1;
  });
  expect(parameterNames.every((index) => index >= 0)).toBe(true);

  const ctx = createContext();
  ctx.funcSources[0] = table;
  ctx.funcStmts[0] = functionIndex;
  ctx.funcParamStarts[0] = 0;
  ctx.funcParamCounts[0] = parameterNames.length;
  ctx.funcParamNames.push(...parameterNames.map((node) => astInternId(table, node, ctx)));
  ctx.activeFunction = 0;

  expect(tableTypeof(table, parameterNames[0], ctx)).toBe("number");
  expect(tableTypeof(table, parameterNames[1], ctx)).toBe("boolean");
  expect(tableTypeof(table, parameterNames[2], ctx)).toBe("string");
  expect(tableTypeof(table, parameterNames[3], ctx)).toBe("undefined");
});

test("table typeof stops recursive return-type inference at a repeated AST node", () => {
  const table = parse(
    "function recurse(flag: boolean) { return flag && recurse(flag); } " +
    "const result = recurse(true);",
  );
  const callIndex = Array.from(table.kinds).findIndex((kind, index) => {
    if (kind !== SyntaxKind.CallExpression) return false;
    const callee = table.firstChildren[index];
    return callee !== -1 && astTextEquals(table, callee, "recurse");
  });

  expect(callIndex).toBeGreaterThanOrEqual(0);
  expect(tableTypeof(table, callIndex, createContext())).toBeUndefined();
});

test("postfix updates reject undefined packed bindings without partial code", () => {
  const baseline = createContext();
  generate(parse("let absent;"), baseline);
  const ctx = createContext();
  generate(parse("let absent; absent++;"), ctx);

  expect(ctx.warnings.size).toBeGreaterThan(0);
  expect(ctx.instructs).toEqual(baseline.instructs);
  expect(ctx.undefinedVars[0]).toBe(1);
});

test("compound assignments reject undefined packed bindings without partial code", () => {
  const baseline = createContext();
  generate(parse("let absent;"), baseline);
  const ctx = createContext();
  generate(parse("let absent; absent += 1;"), ctx);

  expect(ctx.warnings.size).toBeGreaterThan(0);
  expect(ctx.instructs).toEqual(baseline.instructs);
  expect(ctx.undefinedVars[0]).toBe(1);
});

test("module table reset clears derived undefined binding metadata", () => {
  const ctx = createContext();
  ctx.undefinedVars[3] = 1;

  resetTables(ctx);

  expect(ctx.undefinedVars.length).toBe(0);
});

test("recursive fib keeps packed parameter annotations safe during native lowering", () => {
  const ctx = createContext();
  ctx.modules = globalModules;
  generate(parse(
    "function fib(n: number): number { " +
    "if (n < 2) return n; " +
    "const a = fib(n - 1); " +
    "const b = fib(n - 2); " +
    "return a + b; " +
    "} " +
    "const r = fib(30); " +
    "if (r == 832040) process.exit(0); " +
    "process.exit(1);",
  ), ctx);

  expect(Array.from(ctx.warnings)).toEqual([]);
  expect(ctx.instructs.length).toBeGreaterThan(0);
});

test("typeof uses a boolean parameter annotation inside a function", () => {
  const ctx = createContext();
  generate(parse(
    "function inspect(flag: boolean) { return typeof flag; } " +
    "const kind = inspect(true);",
  ), ctx);

  expect(Array.from(ctx.warnings)).toEqual([]);
  expect(internedText(ctx)).toContain("boolean");
});

test("typeof does not infer an untyped shadowing parameter from a global variable", () => {
  const ctx = createContext();
  generate(parse(
    "const value = \"module string\"; " +
    "function inspect(value) { return typeof value; } " +
    "const kind = inspect(42);",
  ), ctx);

  expect(Array.from(ctx.warnings).some(message =>
    message.includes("TypeOfExpression") || message.includes("typeof")
  )).toBe(true);
  expect(internedText(ctx).split(String.fromCharCode(0))).not.toContain("string");
});

test("typeof module lookup ignores locals declared inside other functions", () => {
  const ctx = createContext();
  generate(parse(
    "function hidden() { const value = \"inner string\"; return value; } " +
    "const kind = typeof value;",
  ), ctx);

  expect(Array.from(ctx.warnings).some(message =>
    message.includes("TypeOfExpression") || message.includes("typeof")
  )).toBe(true);
  expect(internedText(ctx).split(String.fromCharCode(0))).not.toContain("string");
});

test("typeof does not classify a shadowing parameter as a global function", () => {
  const ctx = createContext();
  generate(parse(
    "function helper() { return 1; } " +
    "function inspect(helper) { return typeof helper; } " +
    "const kind = inspect(42);",
  ), ctx);

  expect(Array.from(ctx.warnings).some(message =>
    message.includes("TypeOfExpression") || message.includes("typeof")
  )).toBe(true);
  expect(internedText(ctx).split(String.fromCharCode(0))).not.toContain("function");
});

test("typeof rejects a boolean union parameter instead of erasing undefined", () => {
  const ctx = createContext();
  generate(parse(
    "function inspect(flag: boolean | undefined) { return typeof flag; } " +
    "const kind = inspect(true);",
  ), ctx);

  expect(Array.from(ctx.warnings).some(message =>
    message.includes("TypeOfExpression") || message.includes("typeof")
  )).toBe(true);
  expect(internedText(ctx).split(String.fromCharCode(0))).not.toContain("boolean");
});
