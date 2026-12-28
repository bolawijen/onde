import { expect, test } from "bun:test";
import { compile } from "../harness";
import { getBuffer } from "../../node_modules/codegen/tables";
import { createContext, generateModules } from "../../node_modules/codegen";
import { moduleDefinitions } from "../../node_modules/global/index";
import { loadModules } from "../../node_modules/compiler/plugin";
import { Bytes } from "../../node_modules/bytes";
import { parseAstBytes } from "../support/parser/typescript";

const globalModules = loadModules(moduleDefinitions);

test("new TextEncoder().encode lowers through the TextEncoder plugin", () => {
  const ctx = compile(
    "const source = Bun.argv[2]; " +
    "const encoded = new TextEncoder().encode(source); " +
    "const length = encoded.length; " +
    "const first = encoded[0];",
  );
  expect(Array.from(ctx.warnings)).toEqual([]);
  const id = getBuffer("encoded", ctx);
  expect(id).toBeGreaterThanOrEqual(0);
  expect(ctx.bufferSizes[id]).toBe(1);
  expect(ctx.arrayVars[id]).toBe(1);
  expect(ctx.bufferSigned[id]).toBe(0);
  expect(ctx.bufferLengths[id]).toBe(0);
  expect(Array.from(ctx.warnings)).toEqual([]);
});

test("TextEncoder plugin accepts string literals", () => {
  const ctx = compile('const encoded = new TextEncoder().encode("hello"); const first = encoded[0];');
  expect(Array.from(ctx.warnings)).toEqual([]);
  const id = getBuffer("encoded", ctx);
  expect(id).toBeGreaterThanOrEqual(0);
  expect(ctx.bufferSizes[id]).toBe(1);
  expect(Array.from(ctx.warnings)).toEqual([]);
});

test("TextEncoder plugin accepts a string returned from an imported function", () => {
  const source = new Bytes();
  source.writeUtf8(
    'import { read } from "./text-source"; ' +
    'const encoded = new TextEncoder().encode(read()); const first = encoded[0];',
  );
  const dependency = new Bytes();
  dependency.writeUtf8('export function read(): string { return "hello"; }');

  const ctx = createContext();
  ctx.modules = globalModules;
  const result = generateModules(
    parseAstBytes(source),
    [{ specifier: "./text-source", ast: parseAstBytes(dependency) }],
    ctx,
  );

  expect(Array.from(result.warnings)).toEqual([]);
  const id = getBuffer("encoded", result);
  expect(id).toBeGreaterThanOrEqual(0);
  expect(result.bufferSizes[id]).toBe(1);
});
