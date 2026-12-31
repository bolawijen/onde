import { expect, test } from "bun:test";
import { Bytes } from "../../node_modules/bytes";
import { createContext } from "../../node_modules/codegen/context";
import { readIntern, readInternText } from "../../node_modules/codegen/name";
import { compileSource } from "../../node_modules/compiler/parse";
import { createParseContext } from "../../node_modules/parser/parse";

function compile(text: string, specifiers: string[] = []) {
  const ctx = createContext();
  const parser = createParseContext(new Bytes(new TextEncoder().encode(text)));
  compileSource(parser, ctx, 0, specifiers, specifiers.map((_, index) => index + 1));
  return { parser, ctx };
}

test("type-only names and namespaces require no runtime module or binding", () => {
  const { parser, ctx } = compile(`
    import type { CompileContext as Ctx, Operand, } from "./types";
    import type * as Types from "./annotations"
    import { run as execute, } from "./runtime";
  `, ["./runtime"]);
  expect((parser.namespaceImportNameIds ?? []).map(id => readInternText(id, ctx))).toEqual([]);
  expect((parser.importAliasNameIds ?? []).map(id => readInternText(id, ctx))).toEqual(["execute"]);
  expect(parser.importAliasSourceIndexes).toEqual([1]);
  expect(parser.importAliasSpecifiers).toEqual(["./runtime"]);
  expect(readIntern("CompileContext", ctx)).toBe(-1);
  expect(readIntern("Operand", ctx)).toBe(-1);
  expect(readInternText(parser.importAliasExportNameIds![0], ctx)).toBe("run");
});

test("named imports accept trailing commas and public keyword aliases", () => {
  const { parser, ctx } = compile(`
    import {} from "./empty";
    import { from as make, delete as remove, other, } from "./api";
  `, ["./empty", "./api"]);
  expect(parser.importAliasNameIds!.map(id => readInternText(id, ctx)))
    .toEqual(["make", "remove", "other"]);
  expect(parser.importAliasSourceIndexes).toEqual([2, 2, 2]);
  expect(parser.importAliasExportNameIds!.map(id => readInternText(id, ctx)))
    .toEqual(["from", "delete", "other"]);
});

test("contextual function names and public aliases compile together", () => {
  compile("export function from() { return 1; } export { from as delete, };");
});

test("invalid imports still fail before generating a binding", () => {
  expect(() => compile('import type { X,, } from "./m";')).toThrow("expected imported identifier");
  expect(() => compile('import type * as T "./m";')).toThrow("expected 'from'");
  expect(() => compile('import { delete } from "./m";')).toThrow("expected import alias");
  expect(() => compile('import { X } from "./m";')).toThrow("missing from the scanned module graph");
  expect(() => compile('import { X, X, } from "./m";', ["./m"])).toThrow("duplicate import binding");
});
