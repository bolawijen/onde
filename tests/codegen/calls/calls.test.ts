import { expect, test } from "bun:test";
import { createSourceFile, ScriptTarget, SyntaxKind as TsSyntaxKind } from "typescript";
import { bunArg, bunArgIndex, callExpression, containsCall, containsDivMod } from "../../../src/codegen/calls";
import { evalUserCall } from "../../../src/codegen/call-user-arguments";
import { createContext } from "../../../src/codegen/context";
import { tableTypeof } from "../../../src/codegen/call-types";
import { SyntaxKind } from "../../../src/parser/syntax";
import { generateModules } from "../../../src/codegen";
import { typeScriptAstTable } from "../../support/parser/typescript";
import { ARG_ARRAY, ARG_NUMBER, ARG_REGISTER, ARG_STRING, readArgKind, readArgNumber, readArgString } from "../../../src/codegen/args";
import { argRegister } from "../../../src/codegen/functions";
import { addImm, movFloatImm, movImm, subImm } from "../../../src/codegen/control-flow";
import { readIntern, readInternText, writeIntern, writeNameLocation } from "../../../src/name";
import { sourceUserCall } from "../../../src/codegen/call-user";
import { tableElementAccess } from "../../../src/codegen/eval-element-access";
import { sourceCall } from "../../../src/codegen/call-source-dispatch";
import { parse } from "../../harness";

type TestPluginModule = {
  specifier: string;
  loader: string;
  memberNames: string[];
  memberFunctions: Array<(args: number, context: any) => unknown>;
};

function registerTestPluginModule(
  ctx: ReturnType<typeof createContext>, module: TestPluginModule,
): void {
  const specifiers = ctx.modules[0];
  const loaders = ctx.modules[1];
  const memberStarts = ctx.modules[2];
  const memberCounts = ctx.modules[3];
  const memberNames = ctx.modules[4];
  const memberFunctions = ctx.modules[5];
  const moduleIndex = specifiers.length;
  specifiers[moduleIndex] = module.specifier;
  loaders[moduleIndex] = module.loader;
  memberStarts[moduleIndex] = memberNames.length;
  memberCounts[moduleIndex] = module.memberNames.length;
  for (let index = 0; index < module.memberNames.length; index++) {
    memberNames[memberNames.length] = module.memberNames[index];
    memberFunctions[memberFunctions.length] = module.memberFunctions[index];
  }
}

test("source user calls forward Bun.argv as an indexed argument vector", () => {
  const callFile = createSourceFile("argv-forward.ts", "ns.run(Bun.argv, 1, 2, 3, 4, 5, 6);", ScriptTarget.Latest, true);
  const callTable = typeScriptAstTable(callFile);
  const callIndex = callTable.kinds.findIndex(kind => kind === SyntaxKind.CallExpression);
  const ctx = createContext();
  ctx.processStackBaseOffset = ctx.internPool.length;
  ctx.internPool.push(new Uint8Array(8));
  const namespaceId = writeIntern("ns", ctx);
  const memberId = writeIntern("run", ctx);
  const parameterNames = ["argv", "a", "b", "c", "d", "e", "f"];
  const parameterIds = parameterNames.map(name => writeIntern(name, ctx));
  const parameterId = parameterIds[0];
  ctx.namespaceImportIds.push(namespaceId);
  ctx.namespaceImportStarts.push(0);
  ctx.namespaceImportCounts.push(1);
  ctx.namespaceImportMemberIds.push(memberId);
  ctx.namespaceImportFunctions.push(0);
  ctx.funcParamStarts.push(0);
  ctx.funcParamCounts.push(parameterIds.length);
  ctx.funcParamNames.push(...parameterIds);

  expect(sourceUserCall(0, callTable, callIndex, ctx, () => false)).toBe(true);
  expect(ctx.patchIndexes).toContain(ctx.processStackBaseOffset);
  expect(ctx.arrayVars[parameterId]).toBe(2);

  const accessFile = createSourceFile("argv-index.ts", "argv[2];", ScriptTarget.Latest, true);
  const accessTable = typeScriptAstTable(accessFile);
  const accessIndex = accessTable.kinds.findIndex(kind => kind === SyntaxKind.ElementAccessExpression);
  writeNameLocation(parameterId, ctx);
  expect(tableElementAccess(0, accessTable, accessIndex, ctx, () => false)).toBe(true);
  expect(Array.from(ctx.warnings)).toEqual([]);
});

test("source call lowering supports runtime string endsWith arguments", () => {
  const file = createSourceFile(
    "runtime-string-ends-with.ts",
    'path.endsWith("/src/onde.ts");',
    ScriptTarget.Latest,
    true,
  );
  const table = typeScriptAstTable(file);
  const callIndex = table.kinds.findIndex(kind => kind === SyntaxKind.CallExpression);
  const ctx = createContext();
  writeNameLocation(writeIntern("path", ctx), ctx);

  expect(sourceCall(0, table, callIndex, ctx)).toBe(true);
  expect(ctx.instructs.length).toBeGreaterThan(0);
  expect(Array.from(ctx.warnings)).toEqual([]);
});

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


test("source plugin calls lower identifier arguments without missing helpers", () => {
  const file = createSourceFile(
    "identifier-plugin-call.ts",
    "import { accept } from 'test'; const value = 123; accept(value);",
    ScriptTarget.Latest,
    true,
  );
  const ctx = createContext();
  let argumentKind = -1;
  let argumentValue: number | undefined;
  registerTestPluginModule(ctx, {
    specifier: "test",
    loader: "object",
    memberNames: ["accept"],
      memberFunctions: [function accept(args: number, context: import("../../../src/codegen/context").CompilerContext) {
        argumentKind = readArgKind(args, 0, context);
        argumentValue = readArgNumber(args, 0, context);
      }],
  });
  generateModules(typeScriptAstTable(file), [], ctx);
  expect(Array.from(ctx.warnings)).toEqual([]);
  expect(argumentKind).toBe(ARG_NUMBER);
  expect(argumentValue).toBe(123);
});

test("source plugin byte-buffer args fall back to a register for spilled local buffers", () => {
  const file = createSourceFile(
    "spilled-byte-buffer-plugin-call.ts",
    [
      "import { accept } from 'test';",
      "function writeBuffer(first, second, third, fourth, fifth, sixth) {",
      "const payload = new Uint8Array(8);",
      "accept(payload);",
      "}",
    ].join("\n"),
    ScriptTarget.Latest,
    true,
  );
  const ctx = createContext();
  let argumentKind = -1;
  registerTestPluginModule(ctx, {
    specifier: "test",
    loader: "object",
    memberNames: ["accept"],
      memberFunctions: [function accept(args: number, context: import("../../../src/codegen/context").CompilerContext) {
        argumentKind = readArgKind(args, 0, context);
      }],
  });
  generateModules(typeScriptAstTable(file), [], ctx);
  expect(Array.from(ctx.warnings)).toEqual([]);
  expect(argumentKind).toBe(ARG_REGISTER);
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
  registerTestPluginModule(ctx, {
    specifier: "test",
    loader: "object",
    memberNames: ["accept"],
      memberFunctions: [function accept(args: number, context: import("../../../src/codegen/context").CompilerContext) {
        argumentKind = readArgKind(args, 0, context);
      }],
  });
  generateModules(typeScriptAstTable(file), [], ctx);
  expect(Array.from(ctx.warnings)).toEqual([]);
  expect(argumentKind).toBe(ARG_REGISTER);
});


test("source call argument counting handles long sibling lists without recursion", () => {
  const count = 20_000;
  const source = `import { accept } from 'test'; accept(${Array(count).fill("1").join(",")});`;
  const file = createSourceFile("long-call.ts", source, ScriptTarget.Latest, true);
  const ctx = createContext();
  let receivedCount = -1;
  registerTestPluginModule(ctx, {
    specifier: "test",
    loader: "object",
    memberNames: ["accept"],
      memberFunctions: [function accept(args: number, context: import("../../../src/codegen/context").CompilerContext) {
        receivedCount = context.callArgCounts[args] ?? -1;
      }],
  });
  generateModules(typeScriptAstTable(file), [], ctx);
  expect(receivedCount).toBe(count);
  expect(Array.from(ctx.warnings)).toEqual([]);
});


test("TypeScript function calls preserve earlier arguments across nested calls", () => {
  const file = createSourceFile(
    "nested-function-argument.ts",
    "target(7, inner());",
    ScriptTarget.Latest,
    true,
  );
  const statement = file.statements[0] as import("typescript").ExpressionStatement;
  const call = statement.expression as import("typescript").CallExpression;
  const ctx = createContext();
  ctx.funcParamCounts.push(2);
  let nestedCalls = 0;

  const result = evalUserCall(call, 0, ctx, (dest, expression, context) => {
    if (expression.kind !== TsSyntaxKind.CallExpression) return false;
    nestedCalls++;
    // Model the nested call's use of the first ABI argument register.
    movImm(argRegister(0), 99, context);
    movImm(dest, 42, context);
    return true;
  });

  expect(result).toBe(0);
  expect(nestedCalls).toBe(1);
  expect(ctx.callFuncs).toEqual([0]);
  expect(Array.from(ctx.warnings)).toEqual([]);
  expect([...ctx.instructs.buffer.subarray(0, ctx.instructs.length)]).toContain(0x57); // push rdi
  expect([...ctx.instructs.buffer.subarray(0, ctx.instructs.length)]).toContain(0x5f); // pop rdi
});


test("function calls preserve floating-point argument bits across a nested call", () => {
  const file = createSourceFile(
    "nested-float-function-argument.ts",
    "target(1.5, inner());",
    ScriptTarget.Latest,
    true,
  );
  const call = (file.statements[0] as import("typescript").ExpressionStatement)
    .expression as import("typescript").CallExpression;
  const ctx = createContext();
  ctx.funcParamCounts.push(2);

  expect(evalUserCall(call, 0, ctx, (dest, expression, context) => {
    if (expression.kind !== TsSyntaxKind.CallExpression) return false;
    movImm(dest, 42, context);
    return true;
  })).toBe(0);

  const expected = createContext();
  movFloatImm(argRegister(0), 1.5, expected);
  subImm(4, 8, expected); // align the nested call while preserving one register argument
  expected.instructs.push(0x57); // preserve the raw floating-point bits in rdi
  movImm(argRegister(1), 42, expected);
  expected.instructs.push(0x5f); // restore rdi before the outer call
  addImm(4, 8, expected);

  const actualBytes = [...ctx.instructs.buffer.subarray(0, ctx.instructs.length)];
  const expectedBytes = [...expected.instructs.buffer.subarray(0, expected.instructs.length)];
  expect(actualBytes.slice(0, expectedBytes.length)).toEqual(expectedBytes);
  expect(ctx.callFuncs).toEqual([0]);
  expect(Array.from(ctx.warnings)).toEqual([]);
});

test("function calls preserve mixed integer and float arguments across a nested call", () => {
  const file = createSourceFile(
    "nested-mixed-function-arguments.ts",
    "target(11, 1.25, inner());",
    ScriptTarget.Latest,
    true,
  );
  const call = (file.statements[0] as import("typescript").ExpressionStatement)
    .expression as import("typescript").CallExpression;
  const ctx = createContext();
  ctx.funcParamCounts.push(3);

  expect(evalUserCall(call, 0, ctx, (dest, expression, context) => {
    if (expression.kind !== TsSyntaxKind.CallExpression) return false;
    // Nested lowering may overwrite both previously populated ABI registers.
    movImm(argRegister(0), 91, context);
    movImm(argRegister(1), 92, context);
    movImm(dest, 42, context);
    return true;
  })).toBe(0);

  const expected = createContext();
  movImm(argRegister(0), 11, expected);
  movFloatImm(argRegister(1), 1.25, expected);
  expected.instructs.push(0x57, 0x56); // preserve rdi and rsi
  movImm(argRegister(0), 91, expected);
  movImm(argRegister(1), 92, expected);
  movImm(argRegister(2), 42, expected);
  expected.instructs.push(0x5e, 0x5f); // restore rsi and rdi
  expected.instructs.push(0xe8, 0, 0, 0, 0); // outer call rel32

  const actualBytes = [...ctx.instructs.buffer.subarray(0, ctx.instructs.length)];
  const expectedBytes = [...expected.instructs.buffer.subarray(0, expected.instructs.length)];
  expect(actualBytes).toEqual(expectedBytes);
  expect(ctx.callFuncs).toEqual([0]);
  expect(Array.from(ctx.warnings)).toEqual([]);
});

test("TypeScript function calls preserve multiple earlier arguments across nested calls", () => {
  const file = createSourceFile(
    "nested-multiple-function-arguments.ts",
    "target(7, 8, inner());",
    ScriptTarget.Latest,
    true,
  );
  const call = (file.statements[0] as import("typescript").ExpressionStatement)
    .expression as import("typescript").CallExpression;
  const ctx = createContext();
  ctx.funcParamCounts.push(3);

  const result = evalUserCall(call, 0, ctx, (dest, expression, context) => {
    if (expression.kind !== TsSyntaxKind.CallExpression) return false;
    // A nested call may overwrite every earlier ABI argument register.
    movImm(argRegister(0), 91, context);
    movImm(argRegister(1), 92, context);
    movImm(dest, 42, context);
    return true;
  });

  const bytes = [...ctx.instructs.buffer.subarray(0, ctx.instructs.length)];
  expect(result).toBe(0);
  expect(ctx.callFuncs).toEqual([0]);
  expect(Array.from(ctx.warnings)).toEqual([]);
  expect(bytes).toContain(0x57); // push rdi
  expect(bytes).toContain(0x5f); // pop rdi
  expect(bytes).toContain(0x56); // push rsi
  expect(bytes).toContain(0x5e); // pop rsi
});

test("function calls preserve five ABI arguments across a nested sixth argument", () => {
  const file = createSourceFile(
    "nested-sixth-function-argument.ts",
    "target(1, 2, 3, 4, 5, inner());",
    ScriptTarget.Latest,
    true,
  );
  const call = (file.statements[0] as import("typescript").ExpressionStatement)
    .expression as import("typescript").CallExpression;
  const ctx = createContext();
  ctx.funcParamCounts.push(6);

  const result = evalUserCall(call, 0, ctx, (dest, expression, context) => {
    if (expression.kind !== TsSyntaxKind.CallExpression) return false;
    for (let i = 0; i < 5; i++) movImm(argRegister(i), 90 + i, context);
    movImm(dest, 42, context);
    return true;
  });

  const bytes = [...ctx.instructs.buffer.subarray(0, ctx.instructs.length)];
  const contains = (sequence: number[]) =>
    bytes.some((_, index) => sequence.every((value, offset) => bytes[index + offset] === value));

  expect(result).toBe(0);
  expect(ctx.callFuncs).toEqual([0]);
  expect(Array.from(ctx.warnings)).toEqual([]);
  expect(contains([0x57, 0x56, 0x52, 0x51, 0x41, 0x50])).toBe(true);
  expect(contains([0x41, 0x58, 0x59, 0x5a, 0x5e, 0x5f])).toBe(true);
});



test("function calls restore earlier argument registers when a later argument fails", () => {
  const file = createSourceFile(
    "failed-nested-function-argument.ts",
    "target(7, unsupported());",
    ScriptTarget.Latest,
    true,
  );
  const call = (file.statements[0] as import("typescript").ExpressionStatement)
    .expression as import("typescript").CallExpression;
  const ctx = createContext();
  ctx.funcParamCounts.push(2);

  const result = evalUserCall(call, 0, ctx, () => false);
  const bytes = [...ctx.instructs.buffer.subarray(0, ctx.instructs.length)];

  expect(result).toBeUndefined();
  expect(ctx.callFuncs).toEqual([]);
  expect(Array.from(ctx.warnings)).toHaveLength(1);
  expect(bytes).toContain(0x57); // push rdi before lowering the second argument
  expect(bytes).toContain(0x5f); // pop rdi even when the second argument fails
});


test("function calls restore all five earlier ABI arguments when the sixth fails", () => {
  const file = createSourceFile(
    "failed-sixth-function-argument.ts",
    "target(1, 2, 3, 4, 5, unsupported());",
    ScriptTarget.Latest,
    true,
  );
  const call = (file.statements[0] as import("typescript").ExpressionStatement)
    .expression as import("typescript").CallExpression;
  const ctx = createContext();
  ctx.funcParamCounts.push(6);

  const result = evalUserCall(call, 0, ctx, () => false);
  const bytes = [...ctx.instructs.buffer.subarray(0, ctx.instructs.length)];
  const contains = (sequence: number[]) =>
    bytes.some((_, index) => sequence.every((value, offset) => bytes[index + offset] === value));

  expect(result).toBeUndefined();
  expect(ctx.callFuncs).toEqual([]);
  expect(Array.from(ctx.warnings)).toHaveLength(1);
  expect(contains([0x57, 0x56, 0x52, 0x51, 0x41, 0x50])).toBe(true);
  expect(contains([0x41, 0x58, 0x59, 0x5a, 0x5e, 0x5f])).toBe(true);
});


test("function calls balance saved ABI registers for failures at every later argument position", () => {
  const pushSequences = [
    [],
    [0x57],
    [0x57, 0x56],
    [0x57, 0x56, 0x52],
    [0x57, 0x56, 0x52, 0x51],
    [0x57, 0x56, 0x52, 0x51, 0x41, 0x50],
  ];
  const popSequences = [
    [],
    [0x5f],
    [0x5e, 0x5f],
    [0x5a, 0x5e, 0x5f],
    [0x59, 0x5a, 0x5e, 0x5f],
    [0x41, 0x58, 0x59, 0x5a, 0x5e, 0x5f],
  ];

  for (let argumentCount = 2; argumentCount <= 6; argumentCount++) {
    const argumentsList = Array.from({ length: argumentCount - 1 }, (_, index) => String(index + 1));
    argumentsList.push("unsupported()");
    const file = createSourceFile(
      "failed-function-argument-position.ts",
      `target(${argumentsList.join(", ")});`,
      ScriptTarget.Latest,
      true,
    );
    const call = (file.statements[0] as import("typescript").ExpressionStatement)
      .expression as import("typescript").CallExpression;
    const ctx = createContext();
    ctx.funcParamCounts.push(argumentCount);

    expect(evalUserCall(call, 0, ctx, () => false)).toBeUndefined();
    const bytes = [...ctx.instructs.buffer.subarray(0, ctx.instructs.length)];
    const contains = (sequence: number[]) =>
      bytes.some((_, index) => sequence.every((value, offset) => bytes[index + offset] === value));

    expect(ctx.callFuncs).toEqual([]);
    expect(Array.from(ctx.warnings)).toHaveLength(1);
    expect(contains(pushSequences[argumentCount - 1])).toBe(true);
    expect(contains(popSequences[argumentCount - 1])).toBe(true);
  }
});


test("function calls place six integer arguments in their corresponding ABI registers", () => {
  const values = [11, 22, 33, 44, 55, 66];
  const file = createSourceFile(
    "six-function-arguments.ts",
    `target(${values.join(", ")});`,
    ScriptTarget.Latest,
    true,
  );
  const call = (file.statements[0] as import("typescript").ExpressionStatement)
    .expression as import("typescript").CallExpression;
  const ctx = createContext();
  ctx.funcParamCounts.push(values.length);

  expect(evalUserCall(call, 0, ctx, () => false)).toBe(0);
  expect(ctx.callFuncs).toEqual([0]);
  expect(Array.from(ctx.warnings)).toEqual([]);

  const expected = createContext();
  values.forEach((value, index) => movImm(argRegister(index), value, expected));
  const actualBytes = [...ctx.instructs.buffer.subarray(0, ctx.instructs.length)];
  const expectedBytes = [...expected.instructs.buffer.subarray(0, expected.instructs.length)];
  expect(actualBytes.slice(0, expectedBytes.length)).toEqual(expectedBytes);
});

test("function calls place floating-point arguments in every ABI register", () => {
  const values = [1.25, -2.5, 3.75, -4.125, 5.5, -6.25];
  const file = createSourceFile(
    "six-float-function-arguments.ts",
    `target(${values.join(", ")});`,
    ScriptTarget.Latest,
    true,
  );
  const call = (file.statements[0] as import("typescript").ExpressionStatement)
    .expression as import("typescript").CallExpression;
  const ctx = createContext();
  ctx.funcParamCounts.push(values.length);

  expect(evalUserCall(call, 0, ctx, () => false)).toBe(0);
  expect(ctx.callFuncs).toEqual([0]);
  expect(Array.from(ctx.warnings)).toEqual([]);

  const expected = createContext();
  values.forEach((value, index) => movFloatImm(argRegister(index), value, expected));
  const actualBytes = [...ctx.instructs.buffer.subarray(0, ctx.instructs.length)];
  const expectedBytes = [...expected.instructs.buffer.subarray(0, expected.instructs.length)];
  expect(actualBytes.slice(0, expectedBytes.length)).toEqual(expectedBytes);
});

test("function calls interleave integer and floating-point values across all ABI registers", () => {
  const values = [11, 1.25, 33, -2.5, 55, 6.75] as const;
  const file = createSourceFile(
    "mixed-six-function-arguments.ts",
    `target(${values.join(", ")});`,
    ScriptTarget.Latest,
    true,
  );
  const call = (file.statements[0] as import("typescript").ExpressionStatement)
    .expression as import("typescript").CallExpression;
  const ctx = createContext();
  ctx.funcParamCounts.push(values.length);

  expect(evalUserCall(call, 0, ctx, () => false)).toBe(0);
  expect(ctx.callFuncs).toEqual([0]);
  expect(Array.from(ctx.warnings)).toEqual([]);

  const expected = createContext();
  values.forEach((value, index) => {
    if (Number.isInteger(value)) movImm(argRegister(index), value, expected);
    else movFloatImm(argRegister(index), value, expected);
  });
  expected.instructs.push(0xe8, 0, 0, 0, 0); // outer call rel32
  const actualBytes = [...ctx.instructs.buffer.subarray(0, ctx.instructs.length)];
  const expectedBytes = [...expected.instructs.buffer.subarray(0, expected.instructs.length)];
  expect(actualBytes).toEqual(expectedBytes);
});

test("zero-argument function calls record the call without touching ABI argument registers", () => {
  const file = createSourceFile(
    "zero-argument-function-call.ts",
    "target();",
    ScriptTarget.Latest,
    true,
  );
  const call = (file.statements[0] as import("typescript").ExpressionStatement)
    .expression as import("typescript").CallExpression;
  const ctx = createContext();
  ctx.funcParamCounts.push(0);

  const result = evalUserCall(call, 0, ctx, () => {
    throw new Error("zero-argument calls must not lower any arguments");
  });

  expect(result).toBe(0);
  expect(ctx.callFuncs).toEqual([0]);
  expect(Array.from(ctx.warnings)).toEqual([]);
  expect(ctx.instructs.length).toBeGreaterThan(0);
});

test("function calls reject invalid argument counts before lowering any argument", () => {
  const cases = [
    { source: "target(1, 2);", parameterCount: 1 },
    { source: "target(1, 2, 3, 4, 5, 6, 7, 8);", parameterCount: 7 },
  ] as const;

  for (const { source, parameterCount } of cases) {
    const file = createSourceFile("invalid-function-argument-count.ts", source, ScriptTarget.Latest, true);
    const call = (file.statements[0] as import("typescript").ExpressionStatement)
      .expression as import("typescript").CallExpression;
    const ctx = createContext();
    ctx.funcParamCounts.push(parameterCount);

    expect(evalUserCall(call, 0, ctx, () => {
      throw new Error("invalid argument counts must be rejected before lowering");
    })).toBeUndefined();
    expect(ctx.callFuncs).toEqual([]);
    expect(Array.from(ctx.warnings)).toHaveLength(1);
    expect(ctx.instructs.length).toBe(0);
  }
});

test("function call arguments preserve floating-point literals", () => {
  const compile = (literal: string) => {
    const file = createSourceFile("float-function-call.ts", `target(${literal});`, ScriptTarget.Latest, true);
    const call = (file.statements[0] as import("typescript").ExpressionStatement)
      .expression as import("typescript").CallExpression;
    const ctx = createContext();
    ctx.funcParamCounts.push(1);
    expect(evalUserCall(call, 0, ctx, () => false)).toBe(0);
    expect(Array.from(ctx.warnings)).toEqual([]);
    return [...ctx.instructs.buffer.subarray(0, ctx.instructs.length)];
  };

  for (const [literal, value] of [["1.5", 1.5], ["-1.5", -1.5], ["+1.5", 1.5]] as const) {
    const actual = compile(literal);
    const expected = createContext();
    movFloatImm(argRegister(0), value, expected);
    expect(actual.slice(0, expected.instructs.length)).toEqual(
      [...expected.instructs.buffer.subarray(0, expected.instructs.length)],
    );
  }
});

test("function call arguments lower unary plus numeric literals", () => {
  const file = createSourceFile("positive-unary-function-call.ts", "target(+1_000);", ScriptTarget.Latest, true);
  const call = (file.statements[0] as import("typescript").ExpressionStatement)
    .expression as import("typescript").CallExpression;
  const ctx = createContext();
  ctx.funcParamCounts.push(1);

  expect(evalUserCall(call, 0, ctx, () => false)).toBe(0);
  expect(Array.from(ctx.warnings)).toEqual([]);
  expect([...ctx.instructs.buffer.subarray(0, ctx.instructs.length)]).toEqual(
    [...(() => {
      const plain = createContext();
      plain.funcParamCounts.push(1);
      const plainFile = createSourceFile("plain-function-call.ts", "target(1_000);", ScriptTarget.Latest, true);
      const plainCall = (plainFile.statements[0] as import("typescript").ExpressionStatement)
        .expression as import("typescript").CallExpression;
      evalUserCall(plainCall, 0, plain, () => false);
      return plain.instructs.buffer.subarray(0, plain.instructs.length);
    })()],
  );
});

test("function call arguments parse numeric separators in positive and negative literals", () => {
  const compile = (source: string) => {
    const file = createSourceFile("numeric-call.ts", source, ScriptTarget.Latest, true);
    const call = (file.statements[0] as import("typescript").ExpressionStatement)
      .expression as import("typescript").CallExpression;
    const ctx = createContext();
    ctx.funcParamCounts.push(1);
    expect(evalUserCall(call, 0, ctx, () => false)).toBe(0);
    return [...ctx.instructs.buffer.subarray(0, ctx.instructs.length)];
  };

  expect(compile("target(1_000);")).toEqual(compile("target(1000);"));
  expect(compile("target(-1_000);")).toEqual(compile("target(-1000);"));
});


test("source plugin call arguments parse numeric separators", () => {
  const compile = (literal: string) => {
    const file = createSourceFile(
      "numeric-source-call.ts",
      `import { accept } from 'test'; accept(${literal});`,
      ScriptTarget.Latest,
      true,
    );
    const ctx = createContext();
    let argumentValue: number | undefined;
    registerTestPluginModule(ctx, {
      specifier: "test",
      loader: "object",
      memberNames: ["accept"],
      memberFunctions: [function accept(args: number, context: import("../../../src/codegen/context").CompilerContext) {
          argumentValue = readArgNumber(args, 0, context);
        }],
    });
    generateModules(typeScriptAstTable(file), [], ctx);
    expect(Array.from(ctx.warnings)).toEqual([]);
    return argumentValue;
  };

  expect(compile("1_000")).toBe(1000);
  expect(compile("1_000")).toBe(compile("1000"));
});


test("imported TypeScript call arguments parse numeric separators", () => {
  const compile = (literal: string) => {
    const file = createSourceFile(
      "numeric-import-call.ts",
      `accept(${literal});`,
      ScriptTarget.Latest,
      true,
    );
    const call = (file.statements[0] as import("typescript").ExpressionStatement)
      .expression as import("typescript").CallExpression;
    const ctx = createContext();
    const id = writeIntern("accept", ctx);
    ctx.imports.push(id);
    let argumentValue: number | undefined;
    ctx.builtins[id] = (args: number, context: import("../../../src/codegen/context").CompilerContext) => {
      argumentValue = readArgNumber(args, 0, context);
      return undefined;
    };
    expect(callExpression(call, ctx, () => false)).toBeUndefined();
    expect(Array.from(ctx.warnings)).toEqual([]);
    return argumentValue;
  };

  expect(compile("1_000")).toBe(1000);
  expect(compile("1_000")).toBe(compile("1000"));
});


test("imported TypeScript call arguments parse negative numeric separators", () => {
  const file = createSourceFile("negative-numeric-import-call.ts", "accept(-1_000);", ScriptTarget.Latest, true);
  const call = (file.statements[0] as import("typescript").ExpressionStatement)
    .expression as import("typescript").CallExpression;
  const ctx = createContext();
  const id = writeIntern("accept", ctx);
  ctx.imports.push(id);
  let argumentValue: number | undefined;
  ctx.builtins[id] = (args: number, context: import("../../../src/codegen/context").CompilerContext) => {
    argumentValue = readArgNumber(args, 0, context);
    return undefined;
  };
  callExpression(call, ctx, () => false);
  expect(Array.from(ctx.warnings)).toEqual([]);
  expect(argumentValue).toBe(-1000);
});


test("imported TypeScript call arguments warn on unsupported unary expressions", () => {
  for (const source of ["accept(-value);", "accept(~1);"]) {
    const file = createSourceFile("unsupported-unary-import-call.ts", source, ScriptTarget.Latest, true);
    const call = (file.statements[0] as import("typescript").ExpressionStatement)
      .expression as import("typescript").CallExpression;
    const ctx = createContext();
    const id = writeIntern("accept", ctx);
    ctx.imports.push(id);
    ctx.builtins[id] = () => undefined;
    callExpression(call, ctx, () => false);
    expect(Array.from(ctx.warnings)).toHaveLength(1);
    expect(Array.from(ctx.warnings)[0]).toContain("call argument only supports unary plus or minus on numeric literals");
  }
});

test("imported call arguments warn on unresolved identifiers", () => {
  const file = createSourceFile(
    "unknown-identifier-import-call.ts",
    "accept(missingValue);",
    ScriptTarget.Latest,
    true,
  );
  const call = (file.statements[0] as import("typescript").ExpressionStatement)
    .expression as import("typescript").CallExpression;
  const ctx = createContext();
  const id = writeIntern("accept", ctx);
  ctx.imports.push(id);
  ctx.builtins[id] = () => undefined;

  callExpression(call, ctx, () => false);

  expect(Array.from(ctx.warnings)).toHaveLength(1);
  expect(Array.from(ctx.warnings)[0]).toContain('call argument identifier "missingValue" is not a known value');
});

test("imported call arguments warn when string expressions are not statically evaluable", () => {
  const file = createSourceFile(
    "dynamic-string-import-call.ts",
    "accept(value + dynamic());",
    ScriptTarget.Latest,
    true,
  );
  const call = (file.statements[0] as import("typescript").ExpressionStatement)
    .expression as import("typescript").CallExpression;
  const ctx = createContext();
  const id = writeIntern("accept", ctx);
  ctx.imports.push(id);
  ctx.builtins[id] = () => undefined;

  callExpression(call, ctx, () => false);

  expect(Array.from(ctx.warnings)).toHaveLength(1);
  expect(Array.from(ctx.warnings)[0]).toContain("call argument string expressions must be statically evaluable");
});

test("imported call typeof arguments classify nested typeof expressions as strings", () => {
  const file = createSourceFile(
    "nested-typeof-import-call.ts",
    "accept(typeof typeof 1);",
    ScriptTarget.Latest,
    true,
  );
  const call = (file.statements[0] as import("typescript").ExpressionStatement)
    .expression as import("typescript").CallExpression;
  const ctx = createContext();
  const id = writeIntern("accept", ctx);
  ctx.imports.push(id);
  let argumentValue: string | undefined;
  ctx.builtins[id] = (args: number, context: import("../../../src/codegen/context").CompilerContext) => {
    argumentValue = readArgString(args, 0, context);
    return undefined;
  };
  callExpression(call, ctx, () => false);
  expect(Array.from(ctx.warnings)).toEqual([]);
  expect(argumentValue).toBe("string");
});

test("imported TypeScript call arguments lower unary plus numeric literals", () => {
  const file = createSourceFile("positive-unary-import-call.ts", "accept(+1_000);", ScriptTarget.Latest, true);
  const call = (file.statements[0] as import("typescript").ExpressionStatement)
    .expression as import("typescript").CallExpression;
  const ctx = createContext();
  const id = writeIntern("accept", ctx);
  ctx.imports.push(id);
  let argumentValue: number | undefined;
  ctx.builtins[id] = (args: number, context: import("../../../src/codegen/context").CompilerContext) => {
    argumentValue = readArgNumber(args, 0, context);
    return undefined;
  };
  callExpression(call, ctx, () => false);
  expect(Array.from(ctx.warnings)).toEqual([]);
  expect(argumentValue).toBe(1000);
});


test("source call typeof arguments classify void, function, delete, and nested typeof expressions", () => {
  const cases = [
    ["typeof void 0", "undefined"],
    ["typeof (() => 1)", "function"],
    ["typeof delete target.value", "boolean"],
    ["typeof typeof 1", "string"],
  ] as const;

  for (const [expression, expected] of cases) {
    const file = createSourceFile(
      "typeof-source-call.ts",
      `import { accept } from 'test'; accept(${expression});`,
      ScriptTarget.Latest,
      true,
    );
    const ctx = createContext();
    let argumentValue: string | undefined;
    registerTestPluginModule(ctx, {
      specifier: "test",
      loader: "object",
      memberNames: ["accept"],
      memberFunctions: [function accept(args: number, context: import("../../../src/codegen/context").CompilerContext) {
          expect(readArgKind(args, 0, context)).toBe(ARG_STRING);
          argumentValue = readArgString(args, 0, context);
        }],
    });

    generateModules(typeScriptAstTable(file), [], ctx);
    expect(Array.from(ctx.warnings)).toEqual([]);
    expect(argumentValue).toBe(expected);
  }
});


test("source call typeof arguments classify binary expression results", () => {
  const cases = [
    ["typeof (1 < 2)", "boolean"],
    ["typeof (1 === 1)", "boolean"],
    ["typeof (true && false)", "boolean"],
    ['typeof ("value" + target)', "string"],
    ["typeof (1 + 2)", "number"],
  ] as const;

  for (const [expression, expected] of cases) {
    const file = createSourceFile(
      "typeof-binary-source-call.ts",
      `import { accept } from 'test'; accept(${expression});`,
      ScriptTarget.Latest,
      true,
    );
    const ctx = createContext();
    let argumentValue: string | undefined;
    registerTestPluginModule(ctx, {
      specifier: "test",
      loader: "object",
      memberNames: ["accept"],
      memberFunctions: [function accept(args: number, context: import("../../../src/codegen/context").CompilerContext) {
          expect(readArgKind(args, 0, context)).toBe(ARG_STRING);
          argumentValue = readArgString(args, 0, context);
        }],
    });

    generateModules(typeScriptAstTable(file), [], ctx);
    expect(Array.from(ctx.warnings)).toEqual([]);
    expect(argumentValue).toBe(expected);
  }
});


test("source call typeof arguments classify bigint and regular expression literals", () => {
  const cases = [
    ["typeof 1n", "bigint"],
    ["typeof /onde/", "object"],
  ] as const;

  for (const [expression, expected] of cases) {
    const file = createSourceFile(
      "typeof-literal-source-call.ts",
      `import { accept } from 'test'; accept(${expression});`,
      ScriptTarget.Latest,
      true,
    );
    const ctx = createContext();
    let argumentValue: string | undefined;
    registerTestPluginModule(ctx, {
      specifier: "test",
      loader: "object",
      memberNames: ["accept"],
      memberFunctions: [function accept(args: number, context: import("../../../src/codegen/context").CompilerContext) {
          expect(readArgKind(args, 0, context)).toBe(ARG_STRING);
          argumentValue = readArgString(args, 0, context);
        }],
    });

    generateModules(typeScriptAstTable(file), [], ctx);
    expect(Array.from(ctx.warnings)).toEqual([]);
    expect(argumentValue).toBe(expected);
  }
});


test("source call typeof logical expressions infer the selected operand type", () => {
  const cases = [
    ['typeof ("x" && 1)', "number"],
    ['typeof (0 || "fallback")', "string"],
    ['typeof ("" || 42)', "number"],
    ['typeof (true && "value")', "string"],
  ] as const;

  for (const [expression, expected] of cases) {
    const file = createSourceFile(
      "typeof-logical-source-call.ts",
      `import { accept } from 'test'; accept(${expression});`,
      ScriptTarget.Latest,
      true,
    );
    const ctx = createContext();
    let argumentValue: string | undefined;
    registerTestPluginModule(ctx, {
      specifier: "test",
      loader: "object",
      memberNames: ["accept"],
      memberFunctions: [function accept(args: number, context: import("../../../src/codegen/context").CompilerContext) {
          expect(readArgKind(args, 0, context)).toBe(ARG_STRING);
          argumentValue = readArgString(args, 0, context);
        }],
    });
    generateModules(typeScriptAstTable(file), [], ctx);
    expect(Array.from(ctx.warnings)).toEqual([]);
    expect(argumentValue).toBe(expected);
  }
});


test("source call typeof arguments classify runtime string variables", () => {
  const file = createSourceFile("typeof-runtime-string-call.ts", "import { accept } from 'test'; accept(typeof message);", ScriptTarget.Latest, true);
  const ctx = createContext();
  const messageId = writeIntern("message", ctx);
  ctx.runtimeStringVars[messageId] = 1;
  let argumentValue: string | undefined;
  registerTestPluginModule(ctx, {
    specifier: "test",
    loader: "object",
    memberNames: ["accept"],
      memberFunctions: [function accept(args: number, context: import("../../../src/codegen/context").CompilerContext) {
        expect(readArgKind(args, 0, context)).toBe(ARG_STRING);
        argumentValue = readArgString(args, 0, context);
      }],
  });
  generateModules(typeScriptAstTable(file), [], ctx);
  expect(Array.from(ctx.warnings)).toEqual([]);
  expect(argumentValue).toBe("string");
});


test("source call typeof arguments infer initialized primitive locals", () => {
  const file = createSourceFile(
    "typeof-initialized-source-locals.ts",
    "import { accept } from 'test'; const count = 42; const enabled = true; accept(typeof count, typeof enabled);",
    ScriptTarget.Latest,
    true,
  );
  const ctx = createContext();
  const values: string[] = [];
  registerTestPluginModule(ctx, {
    specifier: "test",
    loader: "object",
    memberNames: ["accept"],
      memberFunctions: [function accept(args: number, context: import("../../../src/codegen/context").CompilerContext) {
        for (let i = 0; i < 2; i++) {
          expect(readArgKind(args, i, context)).toBe(ARG_STRING);
          values.push(readArgString(args, i, context)!);
        }
      }],
  });
  generateModules(typeScriptAstTable(file), [], ctx);
  expect(Array.from(ctx.warnings)).toEqual([]);
  expect(values).toEqual(["number", "boolean"]);
});


test("source call typeof conditional arguments infer matching branch types", () => {
  const cases = [
    ['typeof (flag ? "yes" : "no")', "string"],
    ["typeof (flag ? 1 : 2)", "number"],
  ] as const;

  for (const [expression, expected] of cases) {
    const file = createSourceFile(
      "typeof-conditional-source-call.ts",
      `import { accept } from 'test'; accept(${expression});`,
      ScriptTarget.Latest,
      true,
    );
    const ctx = createContext();
    let argumentValue: string | undefined;
    registerTestPluginModule(ctx, {
      specifier: "test",
      loader: "object",
      memberNames: ["accept"],
      memberFunctions: [function accept(args: number, context: import("../../../src/codegen/context").CompilerContext) {
          expect(readArgKind(args, 0, context)).toBe(ARG_STRING);
          argumentValue = readArgString(args, 0, context);
        }],
    });
    generateModules(typeScriptAstTable(file), [], ctx);
    expect(Array.from(ctx.warnings)).toEqual([]);
    expect(argumentValue).toBe(expected);
  }
});


test("source call typeof conditional arguments select statically known branches", () => {
  const cases = [
    ['typeof (true ? "yes" : 1)', "string"],
    ['typeof (0 ? 1 : "fallback")', "string"],
    ['typeof ("" ? 1 : 2)', "number"],
    ['typeof (1_000 ? "yes" : false)', "string"],
    ['typeof (-0 ? "yes" : 1)', "number"],
    ['typeof (+0 ? 1 : "fallback")', "string"],
    ['typeof (-1 ? "yes" : false)', "string"],
    ['typeof (!0 ? "yes" : 1)', "string"],
    ['typeof (!1 ? 1 : "fallback")', "string"],
    ['typeof (!!0 ? "yes" : false)', "boolean"],
    ['typeof (void 0 ? "yes" : 1)', "number"],
    ['typeof (void 0 ? 1 : "fallback")', "string"],
    ['typeof (1 && 0 ? "yes" : 1)', "number"],
    ['typeof (0 || 1 ? "yes" : 1)', "string"],
    ['typeof ("" || 0 ? "yes" : 1)', "number"],
    ['typeof ("x" && 0 ? "yes" : 1)', "number"],
    ['typeof (typeof missingValue ? "yes" : 1)', "string"],
    ['typeof (`${target()}` ? "yes" : 1)', "string"],
    ['typeof (new MissingConstructor() ? "yes" : 1)', "string"],
    ['typeof (("" as string) ? 1 : "fallback")', "string"],
    ['typeof ((""!) ? 1 : "fallback")', "string"],
    ['typeof (("" satisfies string) ? 1 : "fallback")', "string"],
    ['typeof (-(0 as number) ? "yes" : 1)', "number"],
    ['typeof (-(0n satisfies bigint) ? "yes" : 1)', "number"],
  ] as const;

  for (const [expression, expected] of cases) {
    const file = createSourceFile(
      "typeof-constant-conditional-source-call.ts",
      `import { accept } from 'test'; accept(${expression});`,
      ScriptTarget.Latest,
      true,
    );
    const ctx = createContext();
    let argumentValue: string | undefined;
    registerTestPluginModule(ctx, {
      specifier: "test",
      loader: "object",
      memberNames: ["accept"],
      memberFunctions: [function accept(args: number, context: import("../../../src/codegen/context").CompilerContext) {
          expect(readArgKind(args, 0, context)).toBe(ARG_STRING);
          argumentValue = readArgString(args, 0, context);
        }],
    });
    generateModules(typeScriptAstTable(file), [], ctx);
    expect(Array.from(ctx.warnings)).toEqual([]);
    if (argumentValue !== expected)
      throw new Error(`${expression}: expected ${expected}, received ${argumentValue}`);
  }
});


test("typeof inference follows the truthy branch of a constructor condition", () => {
  const file = createSourceFile(
    "constructor-conditional-typeof.ts",
    'new Example() ? 1 : "fallback";',
    ScriptTarget.Latest,
    true,
  );
  const table = typeScriptAstTable(file);
  const conditionalIndex = table.kinds.findIndex(kind => kind === SyntaxKind.ConditionalExpression);

  expect(conditionalIndex).toBeGreaterThanOrEqual(0);
  expect(tableTypeof(table, conditionalIndex, createContext())).toBe("number");
});


test("namespace function calls lower nested call arguments exactly once", () => {
  const file = createSourceFile(
    "namespace-nested-call-argument.ts",
    "ns.run(inner());",
    ScriptTarget.Latest,
    true,
  );
  const call = (file.statements[0] as import("typescript").ExpressionStatement)
    .expression as import("typescript").CallExpression;
  const ctx = createContext();
  const namespaceId = writeIntern("ns", ctx);
  const memberId = writeIntern("run", ctx);
  ctx.namespaceImportIds.push(namespaceId);
  ctx.namespaceImportStarts.push(0);
  ctx.namespaceImportCounts.push(1);
  ctx.namespaceImportMemberIds.push(memberId);
  ctx.namespaceImportFunctions.push(0);
  ctx.funcParamCounts.push(1);
  let nestedEvaluations = 0;

  const result = callExpression(call, ctx, (dest, expression, context) => {
    if (expression.kind !== TsSyntaxKind.CallExpression) return false;
    nestedEvaluations++;
    movImm(dest, 7, context);
    return true;
  });

  expect(result).toBe(0);
  expect(nestedEvaluations).toBe(1);
  expect(ctx.callFuncs).toEqual([0]);
  expect(Array.from(ctx.warnings)).toEqual([]);
});


test("namespace CallExpr preserves earlier arguments across nested calls", () => {
  const file = createSourceFile(
    "namespace-nested-call-registers.ts",
    "ns.run(7, inner());",
    ScriptTarget.Latest,
    true,
  );
  const call = (file.statements[0] as import("typescript").ExpressionStatement)
    .expression as import("typescript").CallExpression;
  const ctx = createContext();
  const namespaceId = writeIntern("ns", ctx);
  const memberId = writeIntern("run", ctx);
  ctx.namespaceImportIds.push(namespaceId);
  ctx.namespaceImportStarts.push(0);
  ctx.namespaceImportCounts.push(1);
  ctx.namespaceImportMemberIds.push(memberId);
  ctx.namespaceImportFunctions.push(0);
  ctx.funcParamCounts.push(2);

  const result = callExpression(call, ctx, (dest, expression, context) => {
    if (expression.kind !== TsSyntaxKind.CallExpression) return false;
    movImm(argRegister(0), 99, context);
    movImm(dest, 42, context);
    return true;
  });
  const bytes = [...ctx.instructs.buffer.subarray(0, ctx.instructs.length)];

  expect(result).toBe(0);
  expect(ctx.callFuncs).toEqual([0]);
  expect(Array.from(ctx.warnings)).toEqual([]);
  expect(bytes).toContain(0x57); // preserve rdi while lowering the second argument
  expect(bytes).toContain(0x5f); // restore rdi before the outer call
});


test("self-hosted namespace CallExpr unwraps parenthesized callees and receivers", () => {
  const file = createSourceFile(
    "wrapped-namespace-call.ts",
    "((ns).run)(inner());",
    ScriptTarget.Latest,
    true,
  );
  const table = typeScriptAstTable(file);
  const callIndex = table.kinds.findIndex(kind => kind === SyntaxKind.CallExpression);
  expect(callIndex).toBeGreaterThanOrEqual(0);

  const ctx = createContext();
  const namespaceId = writeIntern("ns", ctx);
  const memberId = writeIntern("run", ctx);
  ctx.namespaceImportIds.push(namespaceId);
  ctx.namespaceImportStarts.push(0);
  ctx.namespaceImportCounts.push(1);
  ctx.namespaceImportMemberIds.push(memberId);
  ctx.namespaceImportFunctions.push(0);
  ctx.funcParamCounts.push(1);
  let nestedEvaluations = 0;

  const lowered = sourceUserCall(0, table, callIndex, ctx, (dest, _table, _ctx, expression) => {
    if (table.kinds[expression] !== SyntaxKind.CallExpression) return false;
    nestedEvaluations++;
    movImm(dest, 17, ctx);
    return true;
  });

  expect(lowered).toBe(true);
  expect(nestedEvaluations).toBe(1);
  expect(ctx.callFuncs).toEqual([0]);
  expect(Array.from(ctx.warnings)).toEqual([]);
});


test("self-hosted namespace CallExpr preserves earlier ABI arguments", () => {
  const file = createSourceFile(
    "self-hosted-namespace-nested-registers.ts",
    "ns.run(7, inner());",
    ScriptTarget.Latest,
    true,
  );
  const table = typeScriptAstTable(file);
  const callIndex = table.kinds.findIndex(kind => kind === SyntaxKind.CallExpression);
  expect(callIndex).toBeGreaterThanOrEqual(0);

  const ctx = createContext();
  const namespaceId = writeIntern("ns", ctx);
  const memberId = writeIntern("run", ctx);
  ctx.namespaceImportIds.push(namespaceId);
  ctx.namespaceImportStarts.push(0);
  ctx.namespaceImportCounts.push(1);
  ctx.namespaceImportMemberIds.push(memberId);
  ctx.namespaceImportFunctions.push(0);
  ctx.funcParamCounts.push(2);

  const lowered = sourceUserCall(0, table, callIndex, ctx, (dest, _table, _ctx, expression) => {
    if (table.kinds[expression] !== SyntaxKind.CallExpression) return false;
    movImm(argRegister(0), 99, ctx);
    movImm(dest, 42, ctx);
    return true;
  });
  const bytes = [...ctx.instructs.buffer.subarray(0, ctx.instructs.length)];

  expect(lowered).toBe(true);
  expect(ctx.callFuncs).toEqual([0]);
  expect(Array.from(ctx.warnings)).toEqual([]);
  expect(bytes).toContain(0x57);
  expect(bytes).toContain(0x5f);
});


test("source calls preserve mixed integer and signed float argument positions", () => {
  const file = createSourceFile(
    "source-mixed-signed-float-arguments.ts",
    "ns.run(7, -1.5, 9);",
    ScriptTarget.Latest,
    true,
  );
  const table = typeScriptAstTable(file);
  const callIndex = table.kinds.findIndex(kind => kind === SyntaxKind.CallExpression);
  const ctx = createContext();
  const namespaceId = writeIntern("ns", ctx);
  const memberId = writeIntern("run", ctx);
  ctx.namespaceImportIds.push(namespaceId);
  ctx.namespaceImportStarts.push(0);
  ctx.namespaceImportCounts.push(1);
  ctx.namespaceImportMemberIds.push(memberId);
  ctx.namespaceImportFunctions.push(0);
  ctx.funcParamCounts.push(3);

  const lowered = sourceUserCall(0, table, callIndex, ctx, () => false);
  const expected = createContext();
  movImm(argRegister(0), 7, expected);
  movFloatImm(argRegister(1), -1.5, expected);
  movImm(argRegister(2), 9, expected);
  expected.instructs.push(0xe8, 0, 0, 0, 0); // outer call rel32

  expect(lowered).toBe(true);
  expect(Array.from(ctx.warnings)).toEqual([]);
  expect([...ctx.instructs.buffer.subarray(0, ctx.instructs.length)]).toEqual(
    [...expected.instructs.buffer.subarray(0, expected.instructs.length)],
  );
});

test("source calls preserve float-first mixed ABI argument positions", () => {
  const file = createSourceFile(
    "source-float-first-mixed-arguments.ts",
    "ns.run(-2.25, 8, 3.5);",
    ScriptTarget.Latest,
    true,
  );
  const table = typeScriptAstTable(file);
  const callIndex = table.kinds.findIndex(kind => kind === SyntaxKind.CallExpression);
  const ctx = createContext();
  const namespaceId = writeIntern("ns", ctx);
  const memberId = writeIntern("run", ctx);
  ctx.namespaceImportIds.push(namespaceId);
  ctx.namespaceImportStarts.push(0);
  ctx.namespaceImportCounts.push(1);
  ctx.namespaceImportMemberIds.push(memberId);
  ctx.namespaceImportFunctions.push(0);
  ctx.funcParamCounts.push(3);

  expect(sourceUserCall(0, table, callIndex, ctx, () => false)).toBe(true);
  const expected = createContext();
  movFloatImm(argRegister(0), -2.25, expected);
  movImm(argRegister(1), 8, expected);
  movFloatImm(argRegister(2), 3.5, expected);
  expected.instructs.push(0xe8, 0, 0, 0, 0); // outer call rel32
  expect([...ctx.instructs.buffer.subarray(0, ctx.instructs.length)]).toEqual(
    [...expected.instructs.buffer.subarray(0, expected.instructs.length)],
  );
  expect(Array.from(ctx.warnings)).toEqual([]);
});

test("source calls lower parenthesized signed float arguments in mixed ABI calls", () => {
  const file = createSourceFile(
    "source-parenthesized-signed-float-arguments.ts",
    "ns.run(4, (-0.75), 6);",
    ScriptTarget.Latest,
    true,
  );
  const table = typeScriptAstTable(file);
  const callIndex = table.kinds.findIndex(kind => kind === SyntaxKind.CallExpression);
  const ctx = createContext();
  const namespaceId = writeIntern("ns", ctx);
  const memberId = writeIntern("run", ctx);
  ctx.namespaceImportIds.push(namespaceId);
  ctx.namespaceImportStarts.push(0);
  ctx.namespaceImportCounts.push(1);
  ctx.namespaceImportMemberIds.push(memberId);
  ctx.namespaceImportFunctions.push(0);
  ctx.funcParamCounts.push(3);

  expect(sourceUserCall(0, table, callIndex, ctx, () => false)).toBe(true);
  const expected = createContext();
  movImm(argRegister(0), 4, expected);
  movFloatImm(argRegister(1), -0.75, expected);
  movImm(argRegister(2), 6, expected);
  expected.instructs.push(0xe8, 0, 0, 0, 0); // outer call rel32
  expect([...ctx.instructs.buffer.subarray(0, ctx.instructs.length)]).toEqual(
    [...expected.instructs.buffer.subarray(0, expected.instructs.length)],
  );
  expect(Array.from(ctx.warnings)).toEqual([]);
});

test("self-hosted namespace CallExpr rejects mismatched arity before emitting code", () => {
  const file = createSourceFile(
    "self-hosted-namespace-arity-mismatch.ts",
    "ns.run(7);",
    ScriptTarget.Latest,
    true,
  );
  const table = typeScriptAstTable(file);
  const callIndex = table.kinds.findIndex(kind => kind === SyntaxKind.CallExpression);
  const ctx = createContext();
  const namespaceId = writeIntern("ns", ctx);
  const memberId = writeIntern("run", ctx);
  ctx.namespaceImportIds.push(namespaceId);
  ctx.namespaceImportStarts.push(0);
  ctx.namespaceImportCounts.push(1);
  ctx.namespaceImportMemberIds.push(memberId);
  ctx.namespaceImportFunctions.push(0);
  ctx.funcParamCounts.push(2);

  expect(sourceUserCall(0, table, callIndex, ctx, () => {
    throw new Error("arguments must not be lowered after an arity mismatch");
  })).toBe(false);
  expect(ctx.callFuncs).toEqual([]);
  expect(ctx.instructs.length).toBe(0);
  expect(Array.from(ctx.warnings)).toEqual([
    "source function call at byte 0 expects 2 arguments but got 1",
  ]);
});

test("self-hosted namespace CallExpr rejects calls above the supported argument limit", () => {
  const args = Array.from({ length: 65 }, (_, index) => String(index + 1)).join(", ");
  const file = createSourceFile(
    "self-hosted-namespace-too-many-arguments.ts",
    `ns.run(${args});`,
    ScriptTarget.Latest,
    true,
  );
  const table = typeScriptAstTable(file);
  const callIndex = table.kinds.findIndex(kind => kind === SyntaxKind.CallExpression);
  const ctx = createContext();
  const namespaceId = writeIntern("ns", ctx);
  const memberId = writeIntern("run", ctx);
  ctx.namespaceImportIds.push(namespaceId);
  ctx.namespaceImportStarts.push(0);
  ctx.namespaceImportCounts.push(1);
  ctx.namespaceImportMemberIds.push(memberId);
  ctx.namespaceImportFunctions.push(0);
  ctx.funcParamCounts.push(65);

  expect(sourceUserCall(0, table, callIndex, ctx, () => {
    throw new Error("arguments must not be lowered beyond the supported argument limit");
  })).toBe(false);
  expect(ctx.callFuncs).toEqual([]);
  expect(ctx.instructs.length).toBe(0);
  expect(Array.from(ctx.warnings)).toEqual([
    "source function call at byte 0 has too many arguments",
  ]);
});


test("self-hosted namespace CallExpr restores saved ABI arguments when a later argument fails", () => {
  const file = createSourceFile(
    "self-hosted-namespace-failed-nested-argument.ts",
    "ns.run(7, unsupported());",
    ScriptTarget.Latest,
    true,
  );
  const table = typeScriptAstTable(file);
  const callIndex = table.kinds.findIndex(kind => kind === SyntaxKind.CallExpression);
  const ctx = createContext();
  const namespaceId = writeIntern("ns", ctx);
  const memberId = writeIntern("run", ctx);
  ctx.namespaceImportIds.push(namespaceId);
  ctx.namespaceImportStarts.push(0);
  ctx.namespaceImportCounts.push(1);
  ctx.namespaceImportMemberIds.push(memberId);
  ctx.namespaceImportFunctions.push(0);
  ctx.funcParamCounts.push(2);

  expect(sourceUserCall(0, table, callIndex, ctx, (dest, _table, _ctx, expression) => {
    if (table.kinds[expression] !== SyntaxKind.NumericLiteral) return false;
    movImm(dest, 7, ctx);
    return true;
  })).toBe(false);

  const bytes = [...ctx.instructs.buffer.subarray(0, ctx.instructs.length)];
  expect(ctx.callFuncs).toEqual([]);
  expect(Array.from(ctx.warnings)).toEqual([
    `source function argument at byte ${table.starts[callIndex]} cannot be lowered`,
  ]);
  expect(bytes).toContain(0x57); // saved before attempting the second argument
  expect(bytes).toContain(0x5f); // restored even though the second argument failed
});

test("self-hosted namespace CallExpr balances saved ABI registers for failures at every later argument position", () => {
  const pushSequences = [
    [0x57],
    [0x57, 0x56],
    [0x57, 0x56, 0x52],
    [0x57, 0x56, 0x52, 0x51],
    [0x57, 0x56, 0x52, 0x51, 0x41, 0x50],
  ];
  const popSequences = [
    [0x5f],
    [0x5e, 0x5f],
    [0x5a, 0x5e, 0x5f],
    [0x59, 0x5a, 0x5e, 0x5f],
    [0x41, 0x58, 0x59, 0x5a, 0x5e, 0x5f],
  ];

  for (let argumentCount = 2; argumentCount <= 6; argumentCount++) {
    const argumentsList = Array.from({ length: argumentCount - 1 }, (_, index) => String(index + 1));
    argumentsList.push("unsupported()");
    const file = createSourceFile(
      "self-hosted-failed-argument-position.ts",
      `ns.run(${argumentsList.join(", ")});`,
      ScriptTarget.Latest,
      true,
    );
    const table = typeScriptAstTable(file);
    const callIndex = table.kinds.findIndex(kind => kind === SyntaxKind.CallExpression);
    const ctx = createContext();
    const namespaceId = writeIntern("ns", ctx);
    const memberId = writeIntern("run", ctx);
    ctx.namespaceImportIds.push(namespaceId);
    ctx.namespaceImportStarts.push(0);
    ctx.namespaceImportCounts.push(1);
    ctx.namespaceImportMemberIds.push(memberId);
    ctx.namespaceImportFunctions.push(0);
    ctx.funcParamCounts.push(argumentCount);

    expect(sourceUserCall(0, table, callIndex, ctx, (dest, _table, _ctx, expression) => {
      if (table.kinds[expression] !== SyntaxKind.NumericLiteral) return false;
      movImm(dest, table.starts[expression], ctx);
      return true;
    })).toBe(false);

    const bytes = [...ctx.instructs.buffer.subarray(0, ctx.instructs.length)];
    const contains = (sequence: number[]) =>
      bytes.some((_, index) => sequence.every((value, offset) => bytes[index + offset] === value));

    expect(ctx.callFuncs).toEqual([]);
    expect(Array.from(ctx.warnings)).toEqual([
      `source function argument at byte ${table.starts[callIndex]} cannot be lowered`,
    ]);
    expect(contains(pushSequences[argumentCount - 2])).toBe(true);
    expect(contains(popSequences[argumentCount - 2])).toBe(true);
  }
});


test("packed plugin typeof arguments classify directly from AstTable operands", () => {
  const ctx = createContext();
  const argumentTypes: string[] = [];
  registerTestPluginModule(ctx, {
    specifier: "test",
    loader: "object",
    memberNames: ["accept"],
    memberFunctions: [function accept(args: number, context: import("../../../src/codegen/context").CompilerContext) {
      for (let index = 0; index < 4; index++) {
        argumentTypes.push(readArgString(args, index, context) ?? "");
      }
    }],
  });

  generateModules(parse(
    'import { accept } from "test"; ' +
    'const count = 42; const title = "hello"; ' +
    'accept(typeof count, typeof title, typeof (1 < 2), typeof typeof 1);',
  ), [], ctx);

  expect(Array.from(ctx.warnings)).toEqual([]);
  expect(argumentTypes).toEqual(["number", "string", "boolean", "string"]);
});

test("packed plugin calls forward identifier arguments through their intern ids", () => {
  const ctx = createContext();
  let argumentKind = -1;
  registerTestPluginModule(ctx, {
    specifier: "test",
    loader: "object",
    memberNames: ["accept"],
    memberFunctions: [function accept(args: number, context: import("../../../src/codegen/context").CompilerContext) {
      argumentKind = readArgKind(args, 0, context);
    }],
  });

  generateModules(parse(
    'import { accept } from "test"; const values = [1, 2]; accept(values);',
  ), [], ctx);

  expect(Array.from(ctx.warnings)).toEqual([]);
  expect(argumentKind).toBe(ARG_ARRAY);
});
