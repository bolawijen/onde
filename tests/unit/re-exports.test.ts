import { expect, test } from "bun:test";
import { Bytes } from "../../node_modules/bytes";
import { createParseContext } from "../../node_modules/parser/parse";
import type { ParseContext } from "../../node_modules/parser/lexer";
import { linkReExports } from "../../node_modules/compiler/re-exports";

function moduleContext(
  exportAliases: number[], ids: number[], modules: number[], forwards: number[],
): ParseContext {
  const parseCtx = createParseContext(new Bytes());
  parseCtx.exportAliases = exportAliases;
  parseCtx.exportIds = ids;
  parseCtx.exportModules = modules;
  parseCtx.forwardModules = forwards;
  return parseCtx;
}

test("re-export resolves a module-local public alias to its final binding", () => {
  const entry = moduleContext([10], [20], [0], [2]);
  const math = moduleContext([20], [30], [0], [-1]);

  linkReExports([entry, math], ["entry.ts", "math.ts"], id => String(id));

  expect(entry.exportAliases).toEqual([10]);
  expect(entry.exportIds).toEqual([30]);
  expect(entry.exportModules).toEqual([2]);
  expect(entry.forwardModules).toEqual([-1]);
  expect(math.exportModules).toEqual([0]);
});

test("module ID one is distinct from the this sentinel", () => {
  const entry = moduleContext([10], [11], [0], [-1]);
  const math = moduleContext([20], [10], [0], [1]);

  linkReExports([entry, math], ["entry.ts", "math.ts"], id => String(id));

  expect(math.exportModules).toEqual([1]);
  expect(math.exportIds).toEqual([11]);
});
