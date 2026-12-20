import { expect, test } from "bun:test";
import { Bytes } from "../../node_modules/bytes";
import { parse } from "../../node_modules/parser/parse";
import { createContext } from "../../node_modules/codegen/context";
import { validateLinkedDependencies } from "../../node_modules/codegen/module-validation";

function sourceTable(source: string) {
  const bytes = new Bytes();
  bytes.writeUtf8(source);
  return parse(bytes);
}

function linkedDependency(specifier: string, sourceId: string, source: string) {
  return {
    specifier,
    sourceId,
    ast: sourceTable(source),
  };
}

test("module validation reports mutable top-level state in every linked module", () => {
  const dependencies = [
    linkedDependency("./first", "/src/first.ts", "let first = 1;"),
    linkedDependency("./second", "/src/second.ts", "let second = 2;"),
    linkedDependency("./third", "/src/third.ts", "let third = 3;"),
  ];
  const ctx = createContext();

  expect(validateLinkedDependencies(dependencies, ctx)).toBe(false);
  expect(ctx.warningMessages).toHaveLength(3);
  expect(ctx.warningMessages[0]).toContain("/src/first.ts at byte 0");
  expect(ctx.warningMessages[1]).toContain("/src/second.ts at byte 0");
  expect(ctx.warningMessages[2]).toContain("/src/third.ts at byte 0");
});

test("module validation reports every unsupported top-level call statement", () => {
  const source = sourceTable("initialize();\nfinalize();");
  const ctx = createContext();

  expect(validateLinkedDependencies([{
    specifier: "./calls",
    sourceId: "/src/calls.ts",
    ast: source,
  }], ctx)).toBe(false);
  expect(ctx.warningMessages).toHaveLength(2);
  const first = source.firstChildren[0];
  const second = source.nextSiblings[first];
  expect(ctx.warningMessages[0]).toContain("at byte " + source.starts[first]);
  expect(ctx.warningMessages[1]).toContain("at byte " + source.starts[second]);
});

test("module validation reports every duplicate exported alias in one module", () => {
  const dependencies = [linkedDependency(
    "./exports",
    "/src/exports.ts",
    "export { first as repeated, second as repeated, third as other, fourth as other };",
  )];
  const ctx = createContext();

  expect(validateLinkedDependencies(dependencies, ctx)).toBe(false);
  expect(ctx.warningMessages).toEqual([
    'linked module "./exports" declares duplicate export "repeated"',
    'linked module "./exports" declares duplicate export "other"',
  ]);
});

test("module validation continues after duplicate exported top-level state", () => {
  const dependencies = [
    linkedDependency("./first", "/src/first.ts", "export const value = 1;"),
    linkedDependency("./second", "/src/second.ts", "export const value = 2;"),
    linkedDependency("./third", "/src/third.ts", "export const value = 3;"),
  ];
  const ctx = createContext();

  expect(validateLinkedDependencies(dependencies, ctx)).toBe(false);
  expect(ctx.warningMessages).toHaveLength(2);
  const secondStatement = dependencies[1].ast.firstChildren[0];
  const thirdStatement = dependencies[2].ast.firstChildren[0];
  expect(ctx.warningMessages[0]).toContain(
    "/src/second.ts at byte " + dependencies[1].ast.starts[secondStatement],
  );
  expect(ctx.warningMessages[1]).toContain(
    "/src/third.ts at byte " + dependencies[2].ast.starts[thirdStatement],
  );
});

test("module validation accepts supported constant state in linked modules", () => {
  const dependencies = [
    linkedDependency("./first", "/src/first.ts", "const first = 1;"),
    linkedDependency("./second", "/src/second.ts", "const second = 2;"),
  ];
  const ctx = createContext();

  expect(validateLinkedDependencies(dependencies, ctx)).toBe(true);
  expect(ctx.warningMessages).toEqual([]);
});


test("module validation scans duplicate source identities for unsupported statements", () => {
  const dependencies = [
    linkedDependency("./first", "/src/shared.ts", "if (true) {}"),
    linkedDependency("./second", "/src/shared.ts", "\nif (false) {}"),
  ];
  const ctx = createContext();

  expect(validateLinkedDependencies(dependencies, ctx)).toBe(false);
  expect(ctx.warningMessages).toHaveLength(3);
  expect(ctx.warningMessages[0]).toContain("/src/shared.ts at byte 0");
  expect(ctx.warningMessages[1]).toBe("duplicate linked module identity: /src/shared.ts");
  expect(ctx.warningMessages[2]).toContain("/src/shared.ts at byte 1");
});

test("module validation scans duplicate specifiers for unsupported statements", () => {
  const dependencies = [
    { specifier: "./shared", ast: sourceTable("if (true) {}") },
    { specifier: "./shared", ast: sourceTable("\nif (false) {}") },
  ];
  const ctx = createContext();

  expect(validateLinkedDependencies(dependencies, ctx)).toBe(false);
  expect(ctx.warningMessages).toHaveLength(3);
  expect(ctx.warningMessages[0]).toContain("./shared at byte 0");
  expect(ctx.warningMessages[1]).toBe("duplicate linked module specifier: ./shared");
  expect(ctx.warningMessages[2]).toContain("./shared at byte 1");
  expect(ctx.localModuleSpecs).toEqual(["./shared"]);
});
