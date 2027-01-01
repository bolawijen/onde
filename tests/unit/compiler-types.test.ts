import { expect, test } from "bun:test";
import { Bytes } from "../../node_modules/bytes";
import { createParseContext } from "../../node_modules/parser/parse";
import { eat } from "../../node_modules/parser/lexer";
import { SyntaxKind } from "../../node_modules/syntax";
import { readAnnotation, skipTypeDeclaration } from "../../node_modules/compiler/types";
import { createContext } from "../../node_modules/codegen/context";
import { setParameterType, scalarBindingFlags, restoreScalarBinding } from "../../node_modules/codegen/binding-types";
import { writeIntern } from "../../node_modules/codegen/name";

function context(source: string) {
  const bytes = new Bytes(source.length);
  bytes.writeUtf8(source);
  return createParseContext(bytes);
}

test("readAnnotation consumes nested generic, object, and array types", () => {
  const parseCtx = context(": Map<string, { value: number[] }> = input");
  expect(readAnnotation(parseCtx)).toBe("Map<string,{value:number[]}>");
  expect(eat(parseCtx)).toBe(SyntaxKind.EqualsToken);
});

test("readAnnotation handles nested generic closers in one token", () => {
  const parseCtx = context(": Map<string, Set<number>> = input");
  expect(readAnnotation(parseCtx)).toBe("Map<string,Set<number>>");
  expect(eat(parseCtx)).toBe(SyntaxKind.EqualsToken);
});

test("readAnnotation leaves the cursor unchanged when no annotation exists", () => {
  const parseCtx = context("value");
  expect(readAnnotation(parseCtx)).toBe("");
  expect(eat(parseCtx)).toBe(SyntaxKind.Identifier);
});

test("readAnnotation leaves a function body brace for the function parser", () => {
  const parseCtx = context("(): { value: number } { return value; }");
  eat(parseCtx);
  eat(parseCtx);
  expect(readAnnotation(parseCtx)).toBe("{value:number}");
  expect(eat(parseCtx)).toBe(SyntaxKind.OpenBraceToken);
});

test("readAnnotation supports object return types in callback annotations", () => {
  const parseCtx = context(": (value: number) => { result: number } = callback");
  expect(readAnnotation(parseCtx)).toBe("(value:number)=>{result:number}");
  expect(eat(parseCtx)).toBe(SyntaxKind.EqualsToken);
});

test("skipTypeDeclaration skips nested object aliases before the next declaration", () => {
  const parseCtx = context("type Alias = { nested: { value: string } };\nfunction live() {}");
  expect(eat(parseCtx)).toBe(SyntaxKind.TypeKeyword);
  skipTypeDeclaration(SyntaxKind.TypeKeyword, parseCtx);
  expect(eat(parseCtx)).toBe(SyntaxKind.FunctionKeyword);
});

test("skipTypeDeclaration handles nested generic aliases without semicolons", () => {
  const parseCtx = context("type Alias = Map<string, Set<number>>\nconst live = 1;");
  expect(eat(parseCtx)).toBe(SyntaxKind.TypeKeyword);
  skipTypeDeclaration(SyntaxKind.TypeKeyword, parseCtx);
  expect(eat(parseCtx)).toBe(SyntaxKind.ConstKeyword);
});

test("skipTypeDeclaration skips interfaces with generic object constraints", () => {
  const parseCtx = context("interface Alias<T extends { value: string }> { nested: { item: T }; }\nconst live = 1;");
  expect(eat(parseCtx)).toBe(SyntaxKind.InterfaceKeyword);
  skipTypeDeclaration(SyntaxKind.InterfaceKeyword, parseCtx);
  expect(eat(parseCtx)).toBe(SyntaxKind.ConstKeyword);
});

test("CompileContext parameters expose SoA fields", () => {
  const ctx = createCompilerContext();
  const id = writeIntern("compileCtx", ctx);
  setParameterType(id, "CompileContext", ctx);
  expect(ctx.currentParseContext!.contextParams[id]).toBe(1);
});


test("BigInt parameters retain their scalar binding through restore", () => {
  const ctx = createCompilerContext();
  const id = writeIntern("value", ctx);
  setParameterType(id, "bigint", ctx);
  const flags = scalarBindingFlags(id, ctx);
  expect(ctx.currentParseContext!.bigintVars[id]).toBe(1);
  ctx.currentParseContext!.bigintVars[id] = 0;
  restoreScalarBinding(id, flags, ctx);
  expect(ctx.currentParseContext!.bigintVars[id]).toBe(1);
});

test("a shadowed optional string restores both bits of the binding", () => {
  const ctx = createCompilerContext();
  const id = writeIntern("name", ctx);
  setParameterType(id, "undefined|string", ctx);
  const flags = scalarBindingFlags(id, ctx);
  setParameterType(id, "boolean", ctx);
  restoreScalarBinding(id, flags, ctx);
  expect(ctx.currentParseContext!.runtimeStringVars[id]).toBe(2);
  expect(ctx.currentParseContext!.booleanVars[id]).toBe(0);
});

function createCompilerContext() {
  const ctx = createContext();
  ctx.currentParseContext = createParseContext(new Bytes());
  return ctx;
}
